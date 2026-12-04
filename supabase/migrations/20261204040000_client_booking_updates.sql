-- RULE-NOTIF-05. Read-only in-app notifications from committed booking activity.
begin;

create function public.list_client_booking_updates(p_cursor jsonb default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  page_size integer;
  cursor_at timestamptz;
  cursor_id uuid;
  cursor_kind text;
begin
  if p_cursor is not null then
    cursor_at := (p_cursor->>'occurredAt')::timestamptz;
    cursor_id := (p_cursor->>'id')::uuid;
    cursor_kind := p_cursor->>'kind';
    if cursor_at is null or not isfinite(cursor_at) or cursor_id is null
      or cursor_kind is null or cursor_kind not in ('booking', 'request') then
      raise sqlstate 'PT422' using message = 'invalid_booking_update_cursor';
    end if;
  end if;

  select (value #>> '{}')::integer into strict page_size
    from private.platform_config where key = 'client_booking_page_size';

  return (
    with booking_events as (
      select h.id, 'booking'::text as kind, b.id as target_id, b.request_id, b.barber_id,
        h.to_status as status, h.created_at as occurred_at
      from public.bookings b
      join public.booking_status_history h on h.booking_id = b.id
      where b.client_id = caller
        and h.to_status in ('accepted_pending_payment', 'paid_confirmed', 'on_the_way', 'arrived',
          'completed_by_barber', 'completion_prompt_sent', 'completed_by_client', 'completed',
          'cancelled', 'disputed', 'refunded', 'admin_resolved')
        and (cursor_id is null or (h.created_at, h.id, 'booking'::text) < (cursor_at, cursor_id, cursor_kind))
      order by h.created_at desc, h.id desc limit page_size + 1
    ), request_events as (
      select r.id, 'request'::text as kind, r.id as target_id, r.id as request_id, r.barber_id,
        r.status::text::public.booking_status as status, r.updated_at as occurred_at
      from public.booking_requests r
      where r.client_id = caller and r.status in ('declined', 'expired', 'cancelled')
        and not exists (select 1 from public.bookings b where b.request_id = r.id)
        and (cursor_id is null or (r.updated_at, r.id, 'request'::text) < (cursor_at, cursor_id, cursor_kind))
      order by r.updated_at desc, r.id desc limit page_size + 1
    ), window_rows as materialized (
      select * from booking_events
      union all
      select * from request_events
      order by occurred_at desc, id desc, kind desc
      limit page_size + 1
    ), ranked as (
      select *, row_number() over (order by occurred_at desc, id desc, kind desc) as position
      from window_rows
    )
    select jsonb_build_object(
      'items', coalesce(jsonb_agg(jsonb_build_object(
        'id', e.id, 'kind', e.kind, 'targetId', e.target_id, 'status', e.status,
        'occurredAt', e.occurred_at,
        'barberName', coalesce(nullif(btrim(s.barber_snapshot->>'displayName'), ''), nullif(btrim(b.display_name), ''))
      ) order by e.position), '[]'::jsonb),
      'nextCursor', case when (select count(*) from window_rows) > page_size then
        (select jsonb_build_object('occurredAt', occurred_at, 'id', id, 'kind', kind)
         from ranked where position = page_size)
      end
    )
    from ranked e
    left join private.booking_request_snapshots s on s.request_id = e.request_id
    left join public.barber_profiles b on b.id = e.barber_id
    where e.position <= page_size
  );
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message = 'invalid_booking_update_cursor';
end;
$$;

revoke all on function public.list_client_booking_updates(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.list_client_booking_updates(jsonb) to authenticated;

commit;
