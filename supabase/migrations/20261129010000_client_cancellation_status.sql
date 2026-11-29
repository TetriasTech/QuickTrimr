-- P3-T08. Project the participant's own lifecycle and customer refund receipt.
begin;

create or replace function public.get_client_booking_request(
  p_request_id uuid default null,p_active_available_now boolean default false
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  result jsonb := private.get_client_booking_request(p_request_id,p_active_available_now);
  booking public.bookings;
  payment public.payments;
  receipt jsonb;
begin
  if result is null then return null; end if;
  select * into payment from public.payments where booking_request_id=(result->>'id')::uuid;
  if result->>'status'='pending' and payment.request_authorised_at is null then
    return result || jsonb_build_object('paymentRequired',true);
  end if;
  if result->>'status'='cancelled' and payment.status='authorisation_cancelled' then
    return result || jsonb_build_object('holdReleased',true);
  end if;
  if result->>'status'='accepted' then
    select * into booking from public.bookings
      where request_id=(result->>'id')::uuid and client_id=auth.uid();
    if not found then return result; end if;
    select jsonb_build_object(
      'bookingId',booking.id,'status','cancelled','ruleApplied',c.rule_applied,
      'refundCents',c.refund_cents,'barberInconvenienceCents',c.inconvenience_cents,
      'capturedCents',booking.gross_cents,'platformRetainedCents',0,'refundStatus',c.status)
      into receipt from private.booking_cancellations c where c.booking_id=booking.id;
    result := result || jsonb_build_object('booking',jsonb_strip_nulls(jsonb_build_object(
      'id',booking.id,'status',booking.status,'cancellation',receipt)));
    if booking.status='cancelled' then return result; end if;
    return result || coalesce(private.booking_capture_notice(booking.id),'{}'::jsonb)
      || case when booking.status='accepted_pending_payment' and payment.recovery_deadline is not null
        then jsonb_build_object('paymentRecoveryDeadline',payment.recovery_deadline)
        else '{}'::jsonb end;
  end if;
  return result;
end
$$;

commit;
