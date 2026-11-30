-- P4-T02. Barber-owned summaries and revocable client details.
begin;

insert into private.platform_config (key, value) values
  ('barber_booking_page_size', '20'),
  ('barber_booking_details_lead_min', '120');

create index barber_bookings_status_idx on public.bookings (barber_id, status);

create function private.require_barber_booking_view() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null or auth.role() is distinct from 'authenticated'
    or coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true'
    or private.current_user_role() is distinct from 'barber'::public.user_role
  then raise insufficient_privilege using message = 'booking_view_forbidden'; end if;
  return caller;
end
$$;

create function private.barber_booking_service_window(
  kind public.booking_type, scheduled_for timestamptz, lead_min integer, server_now timestamptz
) returns boolean language sql immutable set search_path = '' as $$
  select kind = 'available_now' or coalesce(scheduled_for <= server_now + make_interval(mins => lead_min), false);
$$;

create function private.barber_booking_summary(
  booking public.bookings, scheduled_for timestamptz, status_changed_at timestamptz,
  suburb text, service_name text
) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', booking.id, 'bookingType', booking.booking_type, 'status', booking.status,
    'scheduledFor', scheduled_for, 'statusChangedAt', status_changed_at, 'suburb', suburb,
    'serviceName', service_name, 'grossCents', booking.gross_cents,
    'barberNetCents', booking.barber_net_cents, 'currency', 'AUD'
  );
$$;

create function public.list_barber_bookings(p_segment text, p_cursor jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_barber_booking_view();
  server_now timestamptz := statement_timestamp();
  page_size integer;
  lead_min integer;
  cursor_at timestamptz;
  cursor_id uuid;
begin
  if p_segment is null or p_segment not in ('active', 'upcoming', 'past') then
    raise sqlstate 'PT422' using message = 'invalid_booking_segment';
  end if;
  if p_cursor is not null then
    cursor_at := (p_cursor->>'sortAt')::timestamptz;
    cursor_id := (p_cursor->>'id')::uuid;
    if p_cursor->>'segment' is distinct from p_segment or cursor_at is null or not isfinite(cursor_at)
      or cursor_id is null then raise sqlstate 'PT422' using message = 'invalid_booking_cursor'; end if;
  end if;
  select (value #>> '{}')::integer into strict page_size from private.platform_config
    where key = 'barber_booking_page_size';
  select (value #>> '{}')::integer into strict lead_min from private.platform_config
    where key = 'barber_booking_details_lead_min';

  return (
    with source as (
      select b as booking, b.id, r.id as request_id, r.scheduled_for, r.service_category_id,
        coalesce(h.created_at, b.created_at) as status_changed_at,
        private.client_booking_segment(b.status, b.booking_type, r.scheduled_for,
          server_now + make_interval(mins => lead_min)) as segment
      from public.bookings b
      join public.booking_requests r on r.id = b.request_id and r.barber_id = caller
      left join lateral (
        select created_at from public.booking_status_history
        where booking_id = b.id order by created_at desc limit 1
      ) h on true
      where b.barber_id = caller
    ), ordered as (
      select *, case when p_segment = 'upcoming' then scheduled_for else status_changed_at end as sort_at
      from source where segment = p_segment
    ), window_rows as (
      select * from ordered
      where cursor_id is null
        or (p_segment = 'upcoming' and (sort_at, id) > (cursor_at, cursor_id))
        or (p_segment <> 'upcoming' and (sort_at < cursor_at or (sort_at = cursor_at and id > cursor_id)))
      order by case when p_segment = 'upcoming' then sort_at end,
        case when p_segment <> 'upcoming' then sort_at end desc, id
      limit page_size + 1
    ), candidates as (
      select *, row_number() over (
        order by case when p_segment = 'upcoming' then sort_at end,
          case when p_segment <> 'upcoming' then sort_at end desc, id
      ) as position from window_rows
    )
    select jsonb_build_object(
      'items', coalesce(jsonb_agg(private.barber_booking_summary(
        c.booking, c.scheduled_for, c.status_changed_at, s.address_snapshot->>'suburb',
        coalesce(s.service_snapshot->>'displayName', service.display_name)
      ) order by c.position), '[]'::jsonb),
      'nextCursor', case when (select count(*) from candidates) > page_size then
        (select jsonb_build_object('segment', p_segment, 'sortAt', sort_at, 'id', id)
         from candidates where position = page_size)
      end
    )
    from candidates c
    left join private.booking_request_snapshots s on s.request_id = c.request_id
    left join public.service_categories service on service.id = c.service_category_id and s.request_id is null
    where c.position <= page_size
  );
exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
  raise sqlstate 'PT422' using message = 'invalid_booking_cursor';
end
$$;

-- The optional flag gives the app a safe summary when its live connection is unavailable.
create function public.get_barber_booking(p_booking_id uuid, p_include_client boolean default true)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_barber_booking_view();
  server_now timestamptz := statement_timestamp();
  booking public.bookings;
  request public.booking_requests;
  status_changed_at timestamptz;
  service_name text;
  suburb text;
  lead_min integer;
  client jsonb;
  cancelled_or_capture jsonb;
  can_cancel boolean;
begin
  select * into booking from public.bookings where id = p_booking_id and barber_id = caller;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  select * into request from public.booking_requests
    where id = booking.request_id and barber_id = caller and client_id = booking.client_id;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  perform set_config('response.headers', '[{"Cache-Control":"no-store"}]', true);

  select (value #>> '{}')::integer into strict lead_min from private.platform_config
    where key = 'barber_booking_details_lead_min';
  select coalesce(s.service_snapshot->>'displayName', category.display_name),
    nullif(s.address_snapshot->>'suburb', '')
    into service_name, suburb
    from public.booking_requests r
    left join private.booking_request_snapshots s on s.request_id = r.id
    left join public.service_categories category on category.id = r.service_category_id and s.request_id is null
    where r.id = request.id;
  select created_at into status_changed_at from public.booking_status_history
    where booking_id = booking.id order by created_at desc limit 1;

  can_cancel := booking.status in ('paid_confirmed', 'on_the_way', 'arrived')
    and private.booking_cancellation_terms(booking, 'barber', server_now) is not null;
  cancelled_or_capture := public.get_barber_booking_status(booking.id) - 'id' - 'status';

  if p_include_client and request.status = 'accepted'
    and booking.status in ('paid_confirmed', 'on_the_way', 'arrived')
    and private.barber_booking_service_window(booking.booking_type, request.scheduled_for, lead_min, server_now)
    and not private.has_stripe_payment_review_hold(booking.id)
    and not exists (
      select from public.disputes where booking_id = booking.id and status in ('open', 'under_review')
    )
    and exists (
      select from public.payments p join private.payment_capture_events e on e.payment_id = p.id
        and e.booking_id = booking.id and e.outcome = 'captured'
      where p.booking_id = booking.id and p.booking_request_id = request.id and p.status = 'captured'
        and p.gross_cents = booking.gross_cents and p.refunded_cents = 0 and p.stripe_charge_id is not null
    )
  then
    select jsonb_build_object(
      'displayName', s.client_snapshot->>'displayName', 'phone', s.client_snapshot->>'mobile',
      'address', jsonb_build_object(
        'line1', s.address_snapshot->>'line1', 'unit', nullif(s.address_snapshot->>'unit', ''),
        'suburb', s.address_snapshot->>'suburb', 'state', s.address_snapshot->>'state',
        'postcode', s.address_snapshot->>'postcode'
      ),
      'accessNotes', nullif(s.address_snapshot->>'accessNotes', '')
    ) into client
    from private.booking_request_snapshots s where s.request_id = request.id
      and nullif(s.address_snapshot->>'line1', '') is not null
      and nullif(s.address_snapshot->>'suburb', '') is not null
      and nullif(s.address_snapshot->>'state', '') is not null
      and nullif(s.address_snapshot->>'postcode', '') is not null;
  end if;

  return private.barber_booking_summary(
    booking, request.scheduled_for, coalesce(status_changed_at, booking.created_at), suburb, service_name
  ) || coalesce(cancelled_or_capture, '{}'::jsonb) || jsonb_build_object(
    'actions', case when can_cancel then jsonb_build_array('cancel_booking') else '[]'::jsonb end
  ) || case when client is not null then jsonb_build_object('client', client) else '{}'::jsonb end;
end
$$;

-- Invalidate open screens without broadcasting status, money or private fields.
-- The channel uses booking ownership and has no client publish policy.
create policy barber_booking_refresh on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and (select private.current_user_role()) = 'barber'
    and exists (
      select from public.bookings b
      where b.barber_id = (select auth.uid())
        and 'barber-booking:' || b.id::text = (select realtime.topic())
    )
  );

create function private.notify_barber_booking_refresh() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  target uuid;
begin
  case tg_table_name
    when 'bookings' then target := new.id;
    when 'booking_requests' then
      select id into target from public.bookings where request_id = new.id;
    when 'disputes' then target := new.booking_id;
    when 'payments' then target := new.booking_id;
    when 'stripe_payment_reviews' then
      select booking_id into target from public.payments where id = new.payment_id;
  end case;
  if target is not null then
    perform realtime.send('{}'::jsonb, 'booking-changed', 'barber-booking:' || target::text, true);
  end if;
  return new;
end
$$;

create trigger barber_booking_status_refresh after update of status on public.bookings
  for each row when (old.status is distinct from new.status)
  execute function private.notify_barber_booking_refresh();
create trigger barber_booking_request_refresh after update of status on public.booking_requests
  for each row when (old.status = 'accepted' and new.status is distinct from old.status)
  execute function private.notify_barber_booking_refresh();
create trigger barber_booking_dispute_refresh after insert or update of status on public.disputes
  for each row execute function private.notify_barber_booking_refresh();
create trigger barber_booking_payment_refresh after update of status, refunded_cents, stripe_charge_id on public.payments
  for each row when (old.status is distinct from new.status
    or old.refunded_cents is distinct from new.refunded_cents
    or old.stripe_charge_id is distinct from new.stripe_charge_id)
  execute function private.notify_barber_booking_refresh();
create trigger barber_booking_payment_review_refresh after insert on private.stripe_payment_reviews
  for each row execute function private.notify_barber_booking_refresh();

revoke all on function private.require_barber_booking_view(),
  private.barber_booking_service_window(public.booking_type, timestamptz, integer, timestamptz),
  private.barber_booking_summary(public.bookings, timestamptz, timestamptz, text, text),
  private.notify_barber_booking_refresh(), public.list_barber_bookings(text, jsonb),
  public.get_barber_booking(uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.list_barber_bookings(text, jsonb), public.get_barber_booking(uuid, boolean) to authenticated;

commit;
