-- P5-T01 / TRIMR-89. Admin-only aggregate overview and bounded attention pages.
begin;

insert into private.platform_config (key, value)
values ('admin_overview', '{"timezone":"Australia/Sydney","defaultDays":30,"maxDays":90,"pageSize":20}');

create index bookings_awaiting_capture_overview_idx on public.bookings (created_at, id)
  where status = 'accepted_pending_payment';
create index payments_failed_capture_overview_idx on public.payments (created_at, id)
  where status = 'capture_failed';
create index disputes_open_overview_idx on public.disputes (created_at, id) include (status)
  where status in ('open', 'under_review');
create index payout_items_failed_overview_idx on public.payout_batch_items (created_at, id)
  where status = 'failed';

create view private.admin_overview_attention with (security_invoker = true) as
  select 'awaiting_capture'::text as kind, id, status::text, created_at
  from public.bookings where status = 'accepted_pending_payment'
  union all
  select 'failed_capture', id, status::text, created_at
  from public.payments where status = 'capture_failed'
  union all
  select 'open_disputes', id, status::text, created_at
  from public.disputes where status in ('open', 'under_review')
  union all
  select 'failed_payouts', id, status::text, created_at
  from public.payout_batch_items where status = 'failed';

revoke all on private.admin_overview_attention from public, anon, authenticated, service_role;

create function private.admin_overview_boundary(
  value text, zone text, end_of_day boolean, field_name text
) returns timestamptz language plpgsql stable set search_path = '' as $$
begin
  if value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and pg_input_is_valid(value, 'date') then
    return (value::date + end_of_day::integer)::timestamp at time zone zone;
  end if;
  if value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}.*(Z|[+-][0-9]{2}:[0-9]{2})$'
    and pg_input_is_valid(value, 'timestamp with time zone')
  then
    return value::timestamptz;
  end if;
  raise sqlstate 'PT422' using message = 'validation_failed', detail = field_name;
end
$$;

create function private.admin_overview_counts(
  start_at timestamptz, end_at timestamptz
) returns jsonb language sql stable set search_path = '' as $$
  with profiles as (
    select count(*) filter (where role = 'client') as clients,
      count(*) filter (where role = 'barber') as barbers
    from public.profiles where role in ('client', 'barber')
  ), attention as (
    select kind, count(*) as total from private.admin_overview_attention group by kind
  )
  select jsonb_build_object(
    'clientCount', profiles.clients,
    'barberCount', profiles.barbers,
    'activeBookingCount', (
      select count(*) from public.bookings
      where status in ('accepted_pending_payment', 'paid_confirmed', 'on_the_way', 'arrived',
                       'completed_by_barber', 'completion_prompt_sent', 'disputed')
    ),
    'openDisputeCount', coalesce((select total from attention where kind = 'open_disputes'), 0),
    'paymentCounts', (
      select coalesce(jsonb_agg(to_jsonb(t) order by t.status), '[]'::jsonb)
      from (
        select status, count(*) as count from public.payments
        where created_at >= start_at and created_at < end_at group by status
      ) t
    ),
    'earningCounts', (
      select coalesce(jsonb_agg(to_jsonb(t) order by t.status), '[]'::jsonb)
      from (
        select status, count(*) as count from public.barber_earnings
        where created_at >= start_at and created_at < end_at group by status
      ) t
    ),
    'captureFailedCount', coalesce((select total from attention where kind = 'failed_capture'), 0),
    'acceptedPendingPaymentCount', coalesce((select total from attention where kind = 'awaiting_capture'), 0),
    'failedPayoutItemCount', coalesce((select total from attention where kind = 'failed_payouts'), 0)
  ) from profiles;
$$;

create function private.admin_overview_attention_page(
  requested_kind text, after_at timestamptz, after_id uuid, page_size integer
) returns jsonb language sql stable set search_path = '' as $$
  with candidates as (
    select id, status, created_at from private.admin_overview_attention
    where kind = requested_kind and (after_id is null or (created_at, id) > (after_at, after_id))
    order by created_at, id limit page_size + 1
  ), page as (
    select id, status, created_at from candidates order by created_at, id limit page_size
  )
  select jsonb_build_object(
    'kind', requested_kind,
    'rows', coalesce((
      select jsonb_agg(
        jsonb_build_object('reference', id, 'status', status, 'createdAt', created_at)
        order by created_at, id
      ) from page
    ), '[]'::jsonb),
    'nextCursor', case when exists (select from candidates offset page_size) then (
      select jsonb_build_object('reference', id, 'createdAt', created_at)
      from page order by created_at desc, id desc limit 1
    ) end
  );
$$;

create function public.admin_view_platform_analytics(
  p_from text default null, p_to text default null, p_attention text default null,
  p_after_at timestamptz default null, p_after_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  config jsonb;
  zone text;
  today date;
  start_at timestamptz;
  end_at timestamptz;
  start_day date;
  end_day date;
  max_days integer;
begin
  -- This existing guard checks the database role and absolute dashboard session.
  perform private.require_dispute_admin();

  select value into strict config from private.platform_config where key = 'admin_overview';
  zone := config->>'timezone';
  max_days := (config->>'maxDays')::integer;
  today := (statement_timestamp() at time zone zone)::date;

  if (p_from is null) <> (p_to is null) then
    raise sqlstate 'PT422' using message = 'validation_failed',
      detail = case when p_from is null then 'from' else 'to' end;
  end if;
  if p_from is not null and (char_length(p_from) = 10) <> (char_length(p_to) = 10) then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'to';
  end if;
  if p_attention is not null and p_attention not in
    ('awaiting_capture', 'failed_capture', 'open_disputes', 'failed_payouts')
  then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'attention';
  end if;
  if (p_after_at is null) <> (p_after_id is null)
    or (p_after_id is not null and p_attention is null)
    or (p_after_at is not null and not isfinite(p_after_at))
  then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'after';
  end if;

  if p_from is null then
    start_at := (today - ((config->>'defaultDays')::integer - 1))::timestamp at time zone zone;
    end_at := (today + 1)::timestamp at time zone zone;
  else
    start_at := private.admin_overview_boundary(p_from, zone, false, 'from');
    end_at := private.admin_overview_boundary(p_to, zone, true, 'to');
  end if;
  start_day := (start_at at time zone zone)::date;
  end_day := greatest(start_day, ((end_at - interval '1 microsecond') at time zone zone)::date);
  if end_at < start_at or end_day - start_day >= max_days then
    raise sqlstate 'PT422' using message = 'invalid_date_range', detail = 'to';
  end if;

  return private.admin_overview_counts(start_at, end_at) || jsonb_build_object(
    'range', jsonb_build_object('from', start_day, 'to', end_day, 'timezone', zone, 'maxDays', max_days),
    'attention', case when p_attention is not null then
      private.admin_overview_attention_page(p_attention, p_after_at, p_after_id, (config->>'pageSize')::integer)
    end
  );
end
$$;

revoke all on function private.admin_overview_boundary(text, text, boolean, text),
  private.admin_overview_counts(timestamptz, timestamptz),
  private.admin_overview_attention_page(text, timestamptz, uuid, integer),
  public.admin_view_platform_analytics(text, text, text, timestamptz, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_view_platform_analytics(text, text, text, timestamptz, uuid)
  to authenticated;

commit;
