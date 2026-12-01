-- P4-T07 / TRIMR-79. Record the response deadline and notification intent together.
begin;

insert into private.platform_config (key, value)
  values ('completion_response_min', '60');

alter table public.bookings
  add column client_respond_by timestamptz check (isfinite(client_respond_by));

-- P4-T11 sweeps this authoritative due state and rechecks it under the booking lock.
create index booking_barber_completion_due_idx
  on public.bookings (client_respond_by, id)
  where status = 'completed_by_barber' and client_respond_by is not null;

create table private.booking_barber_completed_events (
  booking_id uuid primary key references public.bookings(id) on delete restrict,
  client_id uuid not null references public.client_profiles(id) on delete restrict,
  created_at timestamptz not null
);
alter table private.booking_barber_completed_events enable row level security;
revoke all on private.booking_barber_completed_events from public, anon, authenticated, service_role;

create function public.mark_booking_complete_by_barber(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := private.require_barber_booking_view();
  request public.booking_requests;
  booking public.bookings;
  payment public.payments;
  response_minutes integer;
  recorded_at timestamptz;
  respond_by timestamptz;
begin
  -- Match cancellation and capture's request -> booking -> payment -> earning order.
  select r.* into request from public.booking_requests r
    join public.bookings b on b.request_id = r.id
    where b.id = p_booking_id and b.barber_id = caller and r.barber_id = caller
    for update of r;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;

  select * into booking from public.bookings
    where id = p_booking_id and request_id = request.id
      and barber_id = caller and client_id = request.client_id
    for update;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  if request.status <> 'accepted' or not (
    booking.status in ('paid_confirmed', 'on_the_way', 'arrived')
    or (booking.status = 'completed_by_barber' and booking.client_respond_by is not null)
  ) then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;

  payment := private.earning_capture(booking);
  if payment.status <> 'captured' or payment.refunded_cents <> 0
    or private.barber_travel_has_hold(booking.id)
  then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;

  perform 1 from public.barber_earnings e
    where e.booking_id = booking.id and e.barber_id = caller
      and e.status = 'pending' and e.available_at is null
      and e.gross_cents = booking.gross_cents and e.commission_cents = booking.commission_cents
      and e.barber_net_cents = booking.barber_net_cents
    for update;
  if not found then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;

  respond_by := booking.client_respond_by;
  if booking.status <> 'completed_by_barber' then
    select (value #>> '{}')::integer into strict response_minutes
      from private.platform_config where key = 'completion_response_min';
    if response_minutes is null or response_minutes <= 0 then
      raise exception 'Invalid completion response configuration';
    end if;
    recorded_at := clock_timestamp();
    respond_by := recorded_at + make_interval(mins => response_minutes);

    -- The existing booking-status trigger revokes ETA in this transaction.
    update public.bookings set status = 'completed_by_barber', client_respond_by = respond_by
      where id = booking.id;
    insert into public.booking_status_history
      (booking_id, from_status, to_status, actor_id, actor_role, reason, created_at, updated_at)
      values (booking.id, booking.status, 'completed_by_barber', caller, 'barber',
        'RULE-COMPLETE-02', recorded_at, recorded_at);
    insert into public.audit_logs
      (actor_id, actor_role, action, entity_type, entity_id, previous_value, new_value, reason, created_at, updated_at)
      values (caller, 'barber', 'booking.completed_by_barber', 'bookings', booking.id,
        jsonb_build_object('status', booking.status),
        jsonb_build_object('status', 'completed_by_barber', 'clientRespondBy', respond_by),
        'RULE-COMPLETE-02', recorded_at, recorded_at);
    insert into private.booking_barber_completed_events (booking_id, client_id, created_at)
      values (booking.id, booking.client_id, recorded_at);
  end if;

  return jsonb_build_object('bookingId', booking.id, 'status', 'completed_by_barber',
    'clientRespondBy', respond_by, 'earningStatus', 'pending');
end
$$;

revoke all on function public.mark_booking_complete_by_barber(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.mark_booking_complete_by_barber(uuid) to authenticated;

commit;
