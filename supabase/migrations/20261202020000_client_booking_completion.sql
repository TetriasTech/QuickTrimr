-- P4-T09 / TRIMR-81. Keep completion, dispute and the due worker on one lock order.
begin;

-- Reuse P3-T04 release checks from the public service RPC and the atomic completion.
create function private.release_barber_earning_locked(booking public.bookings, p_earning_id uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  capture public.payments;
  earning public.barber_earnings;
  cancellation_pct integer;
  retained_commission integer;
  applied boolean := false;
  basis text;
begin
  if booking.status = 'disputed' or exists (
    select from public.disputes where booking_id = booking.id and status in ('open', 'under_review')
  ) then
    raise sqlstate 'PT409' using message = 'dispute_open';
  end if;

  capture := private.earning_capture(booking);
  select * into strict earning from public.barber_earnings where id = p_earning_id for update;
  if earning.status = 'pending' then
    if booking.status = 'cancelled' then
      -- P3-T07 records the approved cancellation on its verified Stripe mapping.
      select cancellation_refund_pct into cancellation_pct from private.booking_request_snapshots
        where request_id = booking.request_id;
      if capture.status = 'partially_refunded' and capture.refunded_cents between 1 and capture.gross_cents - 1
        and capture.refunded_cents = (capture.gross_cents::bigint * cancellation_pct + 99) / 100
        and exists (select from private.stripe_refund_mappings
          where payment_id = capture.id and is_cancellation and provider_status = 'succeeded'
            and amount_cents = capture.refunded_cents)
      then
        retained_commission := 0;
        basis := 'cancellation_refund';
      end if;
    elsif capture.status = 'captured' and capture.refunded_cents = 0
      and (booking.status = 'completed' or (booking.status = 'admin_resolved' and exists (
        select from public.disputes where booking_id = booking.id and status = 'resolved_barber_paid'
      )))
    then
      retained_commission := booking.commission_cents;
      basis := case booking.status when 'completed' then 'completion' else 'barber_paid_resolution' end;
    elsif booking.status = 'admin_resolved' and capture.status = 'partially_refunded'
      and capture.refunded_cents between 1 and capture.gross_cents - 1
      and exists (select from public.disputes where booking_id = booking.id and status = 'resolved_partial_refund')
      and capture.refunded_cents = (select sum(amount_cents) from private.stripe_refund_mappings
        where payment_id = capture.id and not is_cancellation and provider_status = 'succeeded')
    then
      -- RULE-PAY-11. Match the shared domain allocation using integer division.
      retained_commission :=
        booking.commission_cents::bigint * (capture.gross_cents - capture.refunded_cents) / capture.gross_cents;
      basis := 'partial_refund_resolution';
    end if;

    if basis is null or earning.barber_id <> booking.barber_id or earning.gross_cents <> capture.gross_cents
      or earning.commission_cents <> retained_commission
      or earning.barber_net_cents <> capture.gross_cents - capture.refunded_cents - retained_commission
    then
      raise sqlstate 'PT409' using message = 'invalid_status_transition';
    end if;

    update public.barber_earnings set status = 'available', available_at = clock_timestamp()
      where id = earning.id returning * into earning;
    insert into public.audit_logs(action, entity_type, entity_id, previous_value, new_value, reason)
      values ('earning.released', 'barber_earnings', earning.id, jsonb_build_object('status', 'pending'),
        jsonb_build_object('status', earning.status, 'barberNetCents', earning.barber_net_cents,
          'availableAt', earning.available_at), basis);
    applied := true;
  end if;

  return jsonb_build_object('earningId', earning.id, 'status', earning.status,
    'applied', applied, 'barberNetCents', earning.barber_net_cents);
end
$$;

create or replace function public.release_barber_earning(p_earning_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  booking public.bookings;
begin
  if auth.role() is distinct from 'service_role' then raise insufficient_privilege; end if;
  if p_earning_id is null then return null; end if; -- authorization probe

  select b.* into booking from public.bookings b
    join public.barber_earnings e on e.booking_id = b.id
    where e.id = p_earning_id for update of b;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  return private.release_barber_earning_locked(booking, p_earning_id);
end
$$;

-- Existing operational records may predate the client-submission details.
alter table public.disputes
  add column reason_category text,
  add column description text,
  add constraint disputes_submission_details_pair check (
    (reason_category is null and description is null)
    or (reason_category is not null and description is not null
      and reason_category ~ '[^[:space:]]' and description ~ '[^[:space:]]')
  );
create unique index disputes_one_active_per_booking_idx on public.disputes (booking_id)
  where status in ('open', 'under_review');

create table private.booking_completion_outcome_events (
  status_history_id uuid primary key references public.booking_status_history(id) on delete restrict,
  booking_id uuid not null references public.bookings(id) on delete restrict,
  barber_id uuid not null references public.barber_profiles(id) on delete restrict,
  status public.booking_status not null check (status in ('completed', 'disputed')),
  created_at timestamptz not null
);
alter table private.booking_completion_outcome_events enable row level security;
revoke all on private.booking_completion_outcome_events from public, anon, authenticated, service_role;

create function private.lock_booking_for_completion(p_booking_id uuid, p_client_id uuid)
returns public.bookings language plpgsql set search_path = '' as $$
declare
  locked_request_id uuid;
  booking public.bookings;
begin
  -- Null is reserved for the internal, non-JWT worker caller.
  -- All writers keep request -> booking -> payment -> earning lock order.
  select r.id into locked_request_id
    from public.bookings b join public.booking_requests r
      on r.id = b.request_id and r.client_id = b.client_id and r.barber_id = b.barber_id
    where b.id = p_booking_id and (p_client_id is null or b.client_id = p_client_id)
      and r.status = 'accepted'
    for update of r;
  if not found then return null; end if;
  select b.* into booking from public.bookings b
    where b.id = p_booking_id and b.request_id = locked_request_id
      and (p_client_id is null or b.client_id = p_client_id)
    for update;
  return booking;
end
$$;

create function private.record_completion_outcome(
  p_booking public.bookings, p_outcome public.booking_status, p_actor_id uuid,
  p_actor_role public.user_role, p_reason text, p_recorded_at timestamptz
) returns void language plpgsql set search_path = '' as $$
declare
  history_id uuid;
begin
  update public.bookings set status = p_outcome where id = p_booking.id;
  insert into public.booking_status_history
    (booking_id, from_status, to_status, actor_id, actor_role, reason, created_at, updated_at)
    values (p_booking.id, p_booking.status, p_outcome, p_actor_id, p_actor_role,
      p_reason, p_recorded_at, p_recorded_at)
    returning id into history_id;
  insert into public.audit_logs
    (actor_id, actor_role, action, entity_type, entity_id, previous_value, new_value, reason, created_at, updated_at)
    values (p_actor_id, p_actor_role, 'booking.' || p_outcome::text, 'bookings', p_booking.id,
      jsonb_build_object('status', p_booking.status), jsonb_build_object('status', p_outcome),
      p_reason, p_recorded_at, p_recorded_at);
  insert into private.booking_completion_outcome_events
    (status_history_id, booking_id, barber_id, status, created_at)
    values (history_id, p_booking.id, p_booking.barber_id, p_outcome, p_recorded_at);
end
$$;

create function private.finish_paid_booking(
  p_booking public.bookings, p_client_id uuid, p_reason text, p_recorded_at timestamptz
) returns void language plpgsql set search_path = '' as $$
declare
  earning_id uuid;
  actor_role public.user_role := case when p_client_id is not null then 'client'::public.user_role end;
begin
  -- The caller owns the booking lock. The release helper locks capture and earning.
  select e.id into earning_id from public.barber_earnings e
    where e.booking_id = p_booking.id and e.status = 'pending' and e.available_at is null;
  if earning_id is null or private.has_stripe_payment_review_hold(p_booking.id) then
    raise sqlstate 'PT409' using message = 'invalid_status_transition';
  end if;
  perform private.record_completion_outcome(
    p_booking, 'completed', p_client_id, actor_role, p_reason, p_recorded_at
  );
  p_booking.status := 'completed';
  if (private.release_barber_earning_locked(p_booking, earning_id)->>'applied') is distinct from 'true' then
    raise sqlstate 'PT409' using message = 'invalid_status_transition';
  end if;
end
$$;

create function private.booking_response_window_open(p_deadline timestamptz, p_server_now timestamptz)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(p_server_now < p_deadline, false)
$$;

create function public.confirm_booking_complete_by_client(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  booking public.bookings := private.lock_booking_for_completion(p_booking_id, caller);
  history public.booking_status_history;
  first_completion boolean;
  recorded_at timestamptz;
  receipt jsonb := jsonb_build_object(
    'bookingId', p_booking_id, 'status', 'completed', 'earningStatus', 'available'
  );
begin
  if booking.id is null then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  if booking.status = 'completed' then
    -- Return the original result only if this client recorded completion.
    select * into history from public.booking_status_history
      where booking_id = booking.id and to_status = 'completed'
      order by created_at desc, id desc limit 1;
    if history.actor_id is distinct from caller or history.actor_role is distinct from 'client'
      or history.reason not in ('RULE-COMPLETE-03', 'RULE-COMPLETE-06') then
      raise sqlstate 'PT409' using message = 'already_completed';
    end if;
    first_completion := history.reason = 'RULE-COMPLETE-03';
  else
    recorded_at := clock_timestamp();
    first_completion := booking.status in ('paid_confirmed', 'on_the_way', 'arrived');
    if not first_completion then
      if booking.status not in ('completed_by_barber', 'completion_prompt_sent') then
        raise sqlstate 'PT409' using message = 'invalid_status_transition';
      end if;
      if not private.booking_response_window_open(booking.client_respond_by, recorded_at) then
        raise sqlstate 'PT409' using message = 'response_window_closed';
      end if;
    end if;
    perform private.finish_paid_booking(
      booking, caller, case when first_completion then 'RULE-COMPLETE-03' else 'RULE-COMPLETE-06' end, recorded_at
    );
  end if;
  return receipt || case when first_completion then '{"completedBy":"client"}'::jsonb else '{}'::jsonb end;
end
$$;

-- Called with the booking lock. P4-T12 adds the separate admin entry point.
create function private.record_booking_dispute(
  p_booking public.bookings, p_actor_id uuid, p_actor_role public.user_role,
  p_reason_category text, p_description text, p_recorded_at timestamptz
) returns uuid language plpgsql set search_path = '' as $$
declare
  dispute_id uuid;
begin
  perform from public.barber_earnings e
    where e.booking_id = p_booking.id and e.barber_id = p_booking.barber_id
      and e.status = 'pending' and e.available_at is null
    for update;
  if not found then raise sqlstate 'PT409' using message = 'invalid_status_transition'; end if;

  insert into public.disputes (booking_id, status, reason_category, description, created_at, updated_at)
    values (p_booking.id, 'open', p_reason_category, p_description, p_recorded_at, p_recorded_at)
    returning id into dispute_id;
  perform private.record_completion_outcome(
    p_booking, 'disputed', p_actor_id, p_actor_role, 'RULE-DISPUTE-02', p_recorded_at
  );
  insert into public.audit_logs
    (actor_id, actor_role, action, entity_type, entity_id, new_value, reason, created_at, updated_at)
    values (p_actor_id, p_actor_role, 'dispute.opened', 'disputes', dispute_id,
      jsonb_build_object('bookingId', p_booking.id, 'status', 'open'),
      'RULE-DISPUTE-06', p_recorded_at, p_recorded_at);
  return dispute_id;
end
$$;

create function public.open_booking_dispute(p_booking_id uuid, p_reason_category text, p_description text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  booking public.bookings;
  recorded_at timestamptz;
  dispute_id uuid;
begin
  if p_reason_category is null or p_reason_category !~ '[^[:space:]]'
    or p_description is null or p_description !~ '[^[:space:]]' then
    raise sqlstate 'PT422' using message = 'invalid_dispute_details';
  end if;
  booking := private.lock_booking_for_completion(p_booking_id, caller);
  if booking.id is null then raise insufficient_privilege using message = 'forbidden'; end if;
  if exists (
    select from public.disputes where booking_id = booking.id and status in ('open', 'under_review')
  ) then raise sqlstate 'PT409' using message = 'dispute_already_open'; end if;

  recorded_at := clock_timestamp();
  if booking.status not in ('completed_by_barber', 'completion_prompt_sent')
    or not private.booking_response_window_open(booking.client_respond_by, recorded_at) then
    raise sqlstate 'PT409' using message = 'dispute_window_closed';
  end if;
  dispute_id := private.record_booking_dispute(
    booking, caller, 'client', p_reason_category, p_description, recorded_at
  );
  return jsonb_build_object('disputeId', dispute_id, 'status', 'open',
    'bookingStatus', 'disputed', 'earningStatus', 'pending');
end
$$;

-- P4-T11 will call this transaction for a specific due stage and deadline.
-- No API/schedule is exposed here. Stale, early, and already applied work does nothing.
create function private.complete_due_booking(
  p_booking_id uuid, p_expected_status public.booking_status, p_deadline timestamptz
) returns boolean language plpgsql set search_path = '' as $$
declare
  booking public.bookings;
  recorded_at timestamptz;
begin
  if p_deadline is null or p_expected_status is null
    or p_expected_status not in ('completed_by_barber', 'completion_prompt_sent')
  then return false; end if;
  booking := private.lock_booking_for_completion(p_booking_id, null);
  recorded_at := clock_timestamp();
  if booking.id is null or booking.status <> p_expected_status
    or booking.client_respond_by is distinct from p_deadline
    or private.booking_response_window_open(p_deadline, recorded_at)
  then return false; end if;

  perform private.finish_paid_booking(booking, null,
    case p_expected_status when 'completed_by_barber' then 'RULE-COMPLETE-02'
      else 'RULE-COMPLETE-04' end, recorded_at);
  return true;
end
$$;

revoke all on function private.release_barber_earning_locked(public.bookings, uuid),
  private.lock_booking_for_completion(uuid, uuid),
  private.record_completion_outcome(public.bookings, public.booking_status, uuid, public.user_role, text, timestamptz),
  private.finish_paid_booking(public.bookings, uuid, text, timestamptz),
  private.booking_response_window_open(timestamptz, timestamptz),
  private.record_booking_dispute(public.bookings, uuid, public.user_role, text, text, timestamptz),
  private.complete_due_booking(uuid, public.booking_status, timestamptz),
  public.confirm_booking_complete_by_client(uuid),
  public.open_booking_dispute(uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.confirm_booking_complete_by_client(uuid),
  public.open_booking_dispute(uuid, text, text) to authenticated;

commit;
