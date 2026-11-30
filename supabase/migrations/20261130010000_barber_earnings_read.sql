-- P3-T05. Read the barber's ledger without changing any earning or payout.
begin;

insert into private.platform_config (key, value)
  values ('barber_earnings_page_size', '20');

create index barber_earnings_history_idx
  on public.barber_earnings (barber_id, created_at desc, id desc);
create index payout_items_barber_history_idx
  on public.payout_batch_items (barber_id, id);

-- The payout projection is read-only, including the admin session check.
-- STABLE lets the first page read totals and payout status from one snapshot.
alter function public.get_payout_status(uuid, uuid, uuid) stable;

create function public.get_barber_earnings(
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  page_size integer;
  summary jsonb;
begin
  if caller is null or private.current_user_role() is distinct from 'barber'::public.user_role then
    raise insufficient_privilege using message = 'forbidden';
  end if;
  if (p_before_created_at is null) <> (p_before_id is null)
    or not isfinite(p_before_created_at) then
    raise sqlstate 'PT422' using message = 'invalid_earnings_cursor',
      detail = 'Provide both cursor fields from nextCursor.';
  end if;

  select (value #>> '{}')::integer into strict page_size
  from private.platform_config where key = 'barber_earnings_page_size';
  if p_before_id is null then
    select jsonb_build_object(
      'totals', jsonb_build_object(
        'pending', coalesce(sum(barber_net_cents) filter (where status = 'pending'), 0),
        'available', coalesce(sum(barber_net_cents) filter (where status = 'available'), 0),
        'queued_for_payout', coalesce(sum(barber_net_cents) filter (where status = 'queued_for_payout'), 0),
        'paid_out', coalesce(sum(barber_net_cents) filter (where status = 'paid_out'), 0)
      ),
      'payout', public.get_payout_status()
    ) into summary from public.barber_earnings where barber_id = caller;
  end if;

  return (
    with candidate as (
      select e.id, e.booking_id, e.created_at, e.status, e.gross_cents,
        e.commission_cents, e.barber_net_cents
      from public.barber_earnings e
      where e.barber_id = caller
        and (p_before_id is null or (e.created_at, e.id) < (p_before_created_at, p_before_id))
      order by e.created_at desc, e.id desc
      limit page_size + 1
    ), page as (
      select * from candidate order by created_at desc, id desc limit page_size
    )
    select jsonb_build_object(
      'summary', summary,
      'earnings', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'bookingId', e.booking_id, 'createdAt', e.created_at, 'status', e.status,
        'grossCents', e.gross_cents, 'commissionCents', e.commission_cents,
        'barberNetCents', e.barber_net_cents,
        'inconvenience', coalesce(c.inconvenience_cents > 0, false)
      ) order by e.created_at desc, e.id desc)
      from page e left join private.booking_cancellations c on c.booking_id = e.booking_id), '[]'::jsonb),
      'nextCursor', case when (select count(*) from candidate) > page_size then
        (select jsonb_build_object('createdAt', created_at, 'id', id)
          from page order by created_at, id limit 1)
      end
    )
  );
end
$$;

revoke all on function public.get_barber_earnings(timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_barber_earnings(timestamptz, uuid) to authenticated;

commit;
