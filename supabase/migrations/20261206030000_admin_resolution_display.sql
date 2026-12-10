-- P5-T08. Read-only, dashboard-guarded financial data for confirmation and receipts.
begin;

create function public.admin_dispute_resolution_context(
  p_dispute_id uuid, p_include_pending_request boolean default false
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  dispute public.disputes;
  booking public.bookings;
  payment public.payments;
  operation private.admin_financial_operations;
  retained_fee integer;
  request jsonb;
  ready boolean;
begin
  perform private.require_active_dashboard_admin();
  select * into dispute from public.disputes where id = p_dispute_id;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  select * into strict booking from public.bookings where id = dispute.booking_id;
  select p.* into payment from public.payments p
    join private.payment_capture_events e on e.payment_id = p.id
      and e.booking_id = booking.id and e.outcome = 'captured'
    where p.booking_id = booking.id and p.booking_request_id = booking.request_id
      and p.gross_cents = booking.gross_cents and p.commission_cents = booking.commission_cents
      and p.barber_net_cents = booking.barber_net_cents and p.stripe_charge_id is not null
      and p.status in ('captured','partially_refunded','refunded','disputed');
  select * into operation from private.admin_financial_operations
    where booking_id = booking.id and dispute_id = dispute.id
    order by created_at desc, id desc limit 1;

  -- With no settled refunds there are no earlier refund fee credits. With a
  -- prior refund, use only current cumulative evidence from a verified receipt.
  if payment.refunded_cents = 0 then
    retained_fee := payment.processing_fee_cents;
  else
    select (op.receipt->>'retainedProcessingFeeCents')::integer into retained_fee
    from private.admin_financial_operations op
    where op.booking_id = booking.id and op.payment_id = payment.id and op.state = 'succeeded'
      and (op.receipt->>'refundedCents')::integer = payment.refunded_cents
    order by op.created_at desc, op.id desc limit 1;
  end if;

  if p_include_pending_request and operation.actor_id = auth.uid()
    and operation.state = 'pending' and dispute.status in ('open','under_review')
  then
    -- The normal projection never returns the saved reason. Only the
    -- original author can retrieve their pending approval for exact replay.
    request := operation.intent || jsonb_build_object('disputeId',dispute.id);
    if operation.outcome <> 'resolved_operational' then
      request := request - 'financialOutcome';
    end if;
  end if;
  ready := dispute.status in ('open','under_review') and booking.status = 'disputed'
    and payment.id is not null and payment.status <> 'disputed'
    and payment.refunded_cents < payment.gross_cents and operation.id is null
    and not private.has_stripe_payment_review_hold(booking.id)
    and exists (select from public.barber_earnings e where e.booking_id = booking.id
      and e.barber_id = booking.barber_id and e.status = 'pending' and e.available_at is null);

  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id)
    values(auth.uid(),'admin','admin.dispute_financial_context_viewed','disputes',dispute.id);
  return jsonb_build_object(
    'disputeStatus',dispute.status,
    'preview',case when ready then jsonb_build_object(
      'capturedCents',payment.gross_cents,
      'commissionCents',payment.commission_cents,
      'refundedCents',payment.refunded_cents,
      'stripeFeeCents',retained_fee) end,
    'operation',case when operation.id is not null then jsonb_build_object(
      'state',operation.state,'canCheck',operation.state = 'pending' and operation.actor_id = auth.uid(),
      'wasSettled',operation.receipt is not null,
      'receipt',case when operation.state = 'succeeded' and dispute.status = operation.outcome
        then operation.receipt end) end,
    'pendingRequest',request
  );
end
$$;

create function public.admin_booking_cancellation_impact(p_booking_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  impact jsonb;
begin
  perform private.require_active_dashboard_admin();
  select jsonb_build_object(
    'status',c.status,
    'capturedCents',p.gross_cents,
    'commissionCents',p.commission_cents,
    'refundCents',case when c.status = 'succeeded' then p.refunded_cents else c.refund_cents end,
    'stripeFeeCents',case when settlement.receipt is not null
      then (settlement.receipt->>'retainedProcessingFeeCents')::integer
      when p.refunded_cents <= c.refund_cents then p.processing_fee_cents end
  ) into impact
  from private.booking_cancellations c
    join public.bookings b on b.id = c.booking_id and b.status = 'cancelled'
    join public.payments p on p.id = c.payment_id and p.booking_id = b.id
    left join lateral (
      select op.receipt from private.admin_financial_operations op
      where op.booking_id = b.id and op.payment_id = p.id and op.cancellation and op.state = 'succeeded'
        and (op.receipt->>'refundedCents')::integer = p.refunded_cents
      order by op.created_at desc, op.id desc limit 1
    ) settlement on true
  where c.booking_id = p_booking_id;
  if impact is not null then
    insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id)
      values(auth.uid(),'admin','admin.cancellation_impact_viewed','bookings',p_booking_id);
  end if;
  return impact;
end
$$;

revoke all on function public.admin_dispute_resolution_context(uuid,boolean),
  public.admin_booking_cancellation_impact(uuid) from public, anon, authenticated, service_role;
grant execute on function public.admin_dispute_resolution_context(uuid,boolean),
  public.admin_booking_cancellation_impact(uuid) to authenticated;

commit;
