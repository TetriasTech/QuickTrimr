-- P4-T08 / TRIMR-80. Project completion eligibility and deadline on the owned detail.
begin;

create function public.get_barber_booking(p_booking_id uuid, p_include_client boolean, p_include_travel_actions boolean,
  p_include_completion boolean)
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

  -- The completion writer rechecks funding and the pending earning under lock.
  if p_include_completion and can_travel and exists (
    select from public.barber_earnings e
    where e.booking_id = booking.id and e.barber_id = caller
      and e.status = 'pending' and e.available_at is null
      and e.gross_cents = booking.gross_cents and e.commission_cents = booking.commission_cents
      and e.barber_net_cents = booking.barber_net_cents
  ) then actions := array_append(actions, 'mark_job_complete'); end if;

  return private.barber_booking_summary(
    booking, request.scheduled_for, coalesce(status_changed_at, booking.created_at), suburb, service_name
  ) || coalesce(cancelled_or_capture, '{}'::jsonb) || jsonb_build_object(
    'actions', to_jsonb(actions)
  ) || case when client is not null then jsonb_build_object('client', client) else '{}'::jsonb end
  || case when p_include_completion and booking.status = 'completed_by_barber'
        and booking.client_respond_by is not null
      then jsonb_build_object('clientRespondBy', booking.client_respond_by)
      else '{}'::jsonb end;
end
$$;

-- Both existing booking detail versions keep their original payloads.
create or replace function public.get_barber_booking(p_booking_id uuid, p_include_client boolean, p_include_travel_actions boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.get_barber_booking(p_booking_id, p_include_client, p_include_travel_actions, false);
$$;

revoke all on function public.get_barber_booking(uuid, boolean, boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.get_barber_booking(uuid, boolean, boolean, boolean) to authenticated;

commit;
