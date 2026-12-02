-- P4-T10 / TRIMR-82. Opt-in completion actions and server clock for the owned detail.
begin;

create function public.get_client_booking(p_booking_id uuid, p_include_completion boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  caller uuid := private.require_booking_request_client();
  server_now timestamptz := statement_timestamp();
  booking public.bookings;
  request public.booking_requests;
  snapshot private.booking_request_snapshots;
  payment public.payments;
  cancellation jsonb;
  status_changed_at timestamptz;
  barber_name text;
  service_name text;
  actions text[] := array[]::text[];
  payment_presentation text;
  completion jsonb := '{}'::jsonb;
  in_response_stage boolean;
  response_open boolean;
  earning public.barber_earnings;
begin
  select * into booking from public.bookings where id = p_booking_id and client_id = caller;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  select * into request from public.booking_requests where id = booking.request_id and client_id = caller;
  if not found then raise sqlstate 'PT404' using message = 'booking_not_found'; end if;
  select * into snapshot from private.booking_request_snapshots where request_id = request.id;
  select * into payment from public.payments where booking_request_id = request.id and booking_id = booking.id;
  select created_at into status_changed_at from public.booking_status_history
    where booking_id = booking.id order by created_at desc limit 1;

  if snapshot.request_id is null then
    select display_name into barber_name from public.barber_profiles where id = booking.barber_id;
    select display_name into service_name from public.service_categories where id = request.service_category_id;
  else
    barber_name := snapshot.barber_snapshot->>'displayName';
    service_name := snapshot.service_snapshot->>'displayName';
  end if;

  if booking.status in ('paid_confirmed', 'on_the_way', 'arrived')
    and private.booking_cancellation_terms(booking, 'client', server_now) is not null then
    actions := array_append(actions, 'cancel_booking');
  end if;
  if request.status = 'accepted' and booking.status = 'accepted_pending_payment'
    and payment.recovery_deadline > server_now
    and payment.status in ('capture_failed', 'requires_authorisation') then
    actions := array_append(actions, 'retry_payment');
  end if;

  payment_presentation := case
    when payment.status in ('refunded', 'partially_refunded') and payment.stripe_charge_id is not null
      then payment.status::text
    when payment.stripe_charge_id is not null and exists (
      select from private.payment_capture_events
      where payment_id = payment.id and booking_id = booking.id and outcome = 'captured'
    ) then 'captured'
    when payment.status = 'authorisation_cancelled' then 'released'
    when payment.status = 'capture_failed'
      or (booking.status = 'accepted_pending_payment' and payment.status = 'requires_authorisation'
        and payment.recovery_deadline is not null) then 'capture_failed'
    when payment.status in ('authorised', 'capture_pending') and payment.authorisation_expires_at > server_now
      then 'held'
    else 'unverified'
  end;

  if p_include_completion then
    in_response_stage := booking.status in ('completed_by_barber', 'completion_prompt_sent');
    response_open := in_response_stage
      and private.booking_response_window_open(booking.client_respond_by, server_now);
    if in_response_stage then
      completion := jsonb_build_object('completion', jsonb_build_object(
        'serverNow', server_now, 'clientRespondBy', booking.client_respond_by
      ));
    end if;

    -- The mutation repeats the ownership, deadline and earning checks under lock.
    if request.status = 'accepted' and request.barber_id = booking.barber_id
      and (response_open or booking.status in ('paid_confirmed', 'on_the_way', 'arrived'))
      and not exists (
        select from public.disputes where booking_id = booking.id and status in ('open', 'under_review')
      ) then
      select e.* into earning from public.barber_earnings e
        where e.booking_id = booking.id and e.barber_id = booking.barber_id
          and e.status = 'pending' and e.available_at is null;
      if found then
        if response_open then actions := array_append(actions, 'report_issue'); end if;
        if payment_presentation = 'captured' and payment.status = 'captured' and payment.refunded_cents = 0
          and payment.gross_cents = booking.gross_cents and payment.commission_cents = booking.commission_cents
          and payment.barber_net_cents = booking.barber_net_cents
          and earning.gross_cents = booking.gross_cents and earning.commission_cents = booking.commission_cents
          and earning.barber_net_cents = booking.barber_net_cents
          and not private.has_stripe_payment_review_hold(booking.id) then
          actions := array_append(actions, 'confirm_complete');
        end if;
      end if;
    end if;
  end if;

  select jsonb_build_object(
    'bookingId', booking.id, 'status', 'cancelled', 'ruleApplied', c.rule_applied,
    'refundCents', c.refund_cents, 'barberInconvenienceCents', c.inconvenience_cents,
    'capturedCents', booking.gross_cents, 'platformRetainedCents', 0, 'refundStatus', c.status
  ) into cancellation from private.booking_cancellations c where c.booking_id = booking.id;

  return private.client_booking_summary(
    booking.id, 'booking', booking.booking_type, booking.status, request.scheduled_for,
    coalesce(status_changed_at, booking.created_at), barber_name, service_name, booking.service_price_cents
  ) || jsonb_build_object(
    'requestId', request.id, 'requestedAt', request.created_at,
    'serviceAddress', case when snapshot.address_snapshot->>'line1' is not null then concat_ws(', ',
      nullif(snapshot.address_snapshot->>'unit', ''), snapshot.address_snapshot->>'line1',
      concat_ws(' ', snapshot.address_snapshot->>'suburb', snapshot.address_snapshot->>'state',
        snapshot.address_snapshot->>'postcode')) end,
    'actions', to_jsonb(actions), 'paymentPresentation', payment_presentation,
    'recoveryEndsAt', case when booking.status = 'accepted_pending_payment' then payment.recovery_deadline end,
    'cancellation', cancellation
  ) || completion;
end
$$;

-- Older builds continue to receive the original strict detail contract.
create or replace function public.get_client_booking(p_booking_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.get_client_booking(p_booking_id, false);
$$;

revoke all on function public.get_client_booking(uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.get_client_booking(uuid, boolean) to authenticated;

commit;
