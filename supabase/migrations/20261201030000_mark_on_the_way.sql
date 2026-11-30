-- P4-T03 / TRIMR-75. RULE-ETA-06 and RULE-ETA-07.
begin;

-- One durable push intent per booking for P6-T02. The recipient comes from the booking.
create table private.booking_on_the_way_events (
  booking_id uuid primary key references public.bookings(id) on delete restrict,
  client_id uuid not null references public.client_profiles(id) on delete restrict,
  created_at timestamptz not null
);
alter table private.booking_on_the_way_events enable row level security;
revoke all on private.booking_on_the_way_events from public, anon, authenticated, service_role;

create function public.mark_booking_on_the_way(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := private.require_barber_booking_view();
  request record;
  booking public.bookings;
  payment public.payments;
  lead_min integer;
  recorded_at timestamptz;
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
  if booking.status = 'on_the_way' then
    raise sqlstate 'PT409' using message = 'already_on_the_way';
  end if;
  if booking.status <> 'paid_confirmed' or request.status <> 'accepted' then
    raise sqlstate 'PT409' using message = 'invalid_status_transition';
  end if;

  payment := private.earning_capture(booking);
  if payment.status <> 'captured' or payment.refunded_cents <> 0
    or private.has_stripe_payment_review_hold(booking.id)
    or exists (select from public.disputes where booking_id = booking.id and status in ('open', 'under_review'))
  then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;

  select (value #>> '{}')::integer into strict lead_min from private.platform_config
    where key = 'barber_booking_details_lead_min';
  recorded_at := clock_timestamp();
  if not private.barber_booking_service_window(booking.booking_type, request.scheduled_for, lead_min, recorded_at)
  then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;

  update public.bookings set status = 'on_the_way' where id = booking.id;
  insert into public.booking_status_history
    (booking_id, from_status, to_status, actor_id, actor_role, reason, created_at, updated_at)
    values (booking.id, booking.status, 'on_the_way', caller, 'barber', 'RULE-ETA-06', recorded_at, recorded_at);
  insert into public.audit_logs
    (actor_id, actor_role, action, entity_type, entity_id, previous_value, new_value, reason, created_at, updated_at)
    values (caller, 'barber', 'booking.on_the_way', 'bookings', booking.id,
      jsonb_build_object('status', booking.status), jsonb_build_object('status', 'on_the_way'),
      'RULE-ETA-06', recorded_at, recorded_at);
  insert into private.booking_on_the_way_events (booking_id, client_id, created_at)
    values (booking.id, booking.client_id, recorded_at);

  return jsonb_build_object('bookingId', booking.id, 'status', 'on_the_way',
    'etaMinutes', null, 'etaUnavailable', true);
end
$$;

revoke all on function public.mark_booking_on_the_way(uuid) from public, anon, authenticated, service_role;
grant execute on function public.mark_booking_on_the_way(uuid) to authenticated;

commit;
