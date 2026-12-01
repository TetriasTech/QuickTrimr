-- P4-T04 / TRIMR-76. Server-authorized travel actions and arrival.
begin;

create function private.barber_travel_has_hold(p_booking_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select private.has_stripe_payment_review_hold(p_booking_id)
    or exists (
      select from public.disputes where booking_id = p_booking_id and status in ('open', 'under_review')
    );
$$;

create function private.record_barber_travel_status(p_booking_id uuid, p_arrive boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  caller uuid := private.require_barber_booking_view();
  request record;
  booking public.bookings;
  payment public.payments;
  lead_min integer;
  recorded_at timestamptz;
  expected_status public.booking_status := case when p_arrive then 'on_the_way' else 'paid_confirmed' end;
  next_status public.booking_status := case when p_arrive then 'arrived' else 'on_the_way' end;
  transition_rule text := case when p_arrive then 'RULE-ETA-08' else 'RULE-ETA-06' end;
begin
  -- Serialize with payment reconciliation and cancellation in request -> booking -> payment order.
  select r.id, r.client_id, r.status, r.scheduled_for into request
    from public.booking_requests r join public.bookings b on b.request_id = r.id
    where b.id = p_booking_id and b.barber_id = caller and r.barber_id = caller
    for update of r;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;

  select * into booking from public.bookings
    where id = p_booking_id and request_id = request.id
      and barber_id = caller and client_id = request.client_id
    for update;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  if not p_arrive and booking.status = 'on_the_way' then
    raise sqlstate 'PT409' using message = 'already_on_the_way';
  end if;
  if booking.status <> expected_status or request.status <> 'accepted' then
    raise sqlstate 'PT409' using message = 'invalid_status_transition';
  end if;

  payment := private.earning_capture(booking);
  if payment.status <> 'captured' or payment.refunded_cents <> 0
    or private.barber_travel_has_hold(booking.id)
  then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;

  recorded_at := clock_timestamp();
  if not p_arrive then
    select (value #>> '{}')::integer into strict lead_min from private.platform_config
      where key = 'barber_booking_details_lead_min';
    if not private.barber_booking_service_window(booking.booking_type, request.scheduled_for, lead_min, recorded_at)
    then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;
  end if;

  update public.bookings set status = next_status where id = booking.id;
  insert into public.booking_status_history
    (booking_id, from_status, to_status, actor_id, actor_role, reason, created_at, updated_at)
    values (booking.id, booking.status, next_status, caller, 'barber', transition_rule, recorded_at, recorded_at);
  insert into public.audit_logs
    (actor_id, actor_role, action, entity_type, entity_id, previous_value, new_value, reason, created_at, updated_at)
    values (caller, 'barber', 'booking.' || next_status::text, 'bookings', booking.id,
      jsonb_build_object('status', booking.status), jsonb_build_object('status', next_status),
      transition_rule, recorded_at, recorded_at);
  if p_arrive then
    return jsonb_build_object('bookingId', booking.id, 'status', next_status);
  end if;

  insert into private.booking_on_the_way_events (booking_id, client_id, created_at)
    values (booking.id, booking.client_id, recorded_at);

  return jsonb_build_object('bookingId', booking.id, 'status', 'on_the_way',
    'etaMinutes', null, 'etaUnavailable', true);
end
$$;

create or replace function public.mark_booking_on_the_way(p_booking_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.record_barber_travel_status(p_booking_id, false);
$$;

create function public.mark_booking_arrived(p_booking_id uuid)
returns jsonb language sql security definer set search_path = '' as $$
  select private.record_barber_travel_status(p_booking_id, true);
$$;

create function public.get_barber_booking(p_booking_id uuid, p_include_client boolean, p_include_travel_actions boolean)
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
  actions text[] := array[]::text[];
  within_window boolean;
  can_travel boolean;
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

  if booking.status in ('paid_confirmed', 'on_the_way', 'arrived')
    and private.booking_cancellation_terms(booking, 'barber', server_now) is not null
  then actions := array_append(actions, 'cancel_booking'); end if;
  cancelled_or_capture := public.get_barber_booking_status(booking.id) - 'id' - 'status';

  within_window := private.barber_booking_service_window(booking.booking_type, request.scheduled_for, lead_min, server_now);
  can_travel := request.status = 'accepted'
    and booking.status in ('paid_confirmed', 'on_the_way', 'arrived')
    and not private.barber_travel_has_hold(booking.id)
    and exists (
      select from public.payments p join private.payment_capture_events e on e.payment_id = p.id
        and e.booking_id = booking.id and e.outcome = 'captured'
      where p.booking_id = booking.id and p.booking_request_id = request.id and p.status = 'captured'
        and p.gross_cents = booking.gross_cents and p.commission_cents = booking.commission_cents
        and p.barber_net_cents = booking.barber_net_cents and p.refunded_cents = 0 and p.stripe_charge_id is not null
    );
  if p_include_travel_actions and can_travel then
    if booking.status = 'paid_confirmed' and within_window then
      actions := array_append(actions, 'mark_on_the_way');
    elsif booking.status = 'on_the_way' then
      actions := array_append(actions, 'mark_arrived');
    end if;
  end if;

  if p_include_client and can_travel and within_window then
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
    'actions', to_jsonb(actions)
  ) || case when client is not null then jsonb_build_object('client', client) else '{}'::jsonb end;
end
$$;

-- Older mobile builds strictly validate the original action list.
create or replace function public.get_barber_booking(p_booking_id uuid, p_include_client boolean default true)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.get_barber_booking(p_booking_id, p_include_client, false);
$$;

revoke all on function private.barber_travel_has_hold(uuid),
  private.record_barber_travel_status(uuid, boolean), public.mark_booking_arrived(uuid),
  public.get_barber_booking(uuid, boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.mark_booking_arrived(uuid),
  public.get_barber_booking(uuid, boolean, boolean) to authenticated;

commit;
