-- P5-T07 / TRIMR-95. Reserve financial work, then apply verified facts.
begin;

create table private.admin_financial_operations (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete restrict,
  payment_id uuid not null references public.payments(id) on delete restrict,
  dispute_id uuid references public.disputes(id) on delete restrict,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  reason text not null check (btrim(reason) <> ''),
  intent jsonb not null,
  outcome public.dispute_status,
  financial_outcome public.dispute_status,
  refund_cents integer not null check (refund_cents >= 0),
  refunded_before integer not null check (refunded_before >= 0),
  cancellation boolean not null,
  cancellation_repair boolean not null,
  replaces_id uuid unique,
  booking_before public.booking_status not null,
  earning_before public.earning_status not null,
  state text not null default 'pending'
    check (state in ('pending','succeeded','failed','correction_due','review')),
  first_claimed_at timestamptz,
  claim_id uuid,
  due_at timestamptz default clock_timestamp(),
  created_at timestamptz not null default clock_timestamp(),
  settled_at timestamptz,
  receipt jsonb,
  check ((dispute_id is null) = (outcome is null)),
  check ((outcome is null) = (financial_outcome is null))
);
alter table private.admin_financial_operations enable row level security;
revoke all on private.admin_financial_operations from public, anon, authenticated, service_role;
create unique index admin_financial_pending_booking_idx on private.admin_financial_operations (booking_id)
  where state = 'pending';
create index admin_financial_booking_order_idx on private.admin_financial_operations (booking_id, created_at desc, id desc);
create index admin_financial_due_idx on private.admin_financial_operations (due_at, id)
  where state in ('pending', 'correction_due');

-- Preserve the original cancellation mapping and its audit when replacing it.
alter table private.booking_cancellations add column admin_replacement_id uuid
  references private.admin_financial_operations(id) on delete restrict;

create function private.admin_financial_hold(
  p_booking_id uuid, p_ignore_operation uuid default null
) returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from private.admin_financial_operations op
    where booking_id = p_booking_id and state in ('pending','failed','correction_due','review')
      and id is distinct from p_ignore_operation
      and not exists (select from private.admin_financial_operations successor where successor.replaces_id = op.id)
  )
$$;

create function private.external_payment_review_hold(
  p_booking_id uuid, p_repair_cancellation boolean default false
) returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from public.bookings b join public.payments p on p.booking_request_id = b.request_id
    join private.stripe_payment_reviews r on r.payment_id = p.id
    left join private.booking_cancellations c on c.booking_id = b.id
    where b.id = p_booking_id and not (
      r.source = 'cancellation_refund_failed' and c.booking_id is not null
      and (p_repair_cancellation or (c.status = 'succeeded' and c.admin_replacement_id is not null))
      and exists (
        select from private.stripe_refund_mappings failed
        where failed.operation_id = c.booking_id and failed.payment_id = r.payment_id
          and failed.stripe_refund_id = r.object_id and failed.provider_status in ('failed','canceled')
      )
    )
  )
$$;

create or replace function private.has_stripe_payment_review_hold(p_booking_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select private.external_payment_review_hold(p_booking_id) or private.admin_financial_hold(p_booking_id)
$$;

create function private.admin_financial_receipt(op private.admin_financial_operations)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('operationId', op.id, 'state', op.state,
    'receipt', case when op.state = 'succeeded' then op.receipt end)
$$;

create function public.authorize_admin_financial_operation(p_intent jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  admin_id uuid := auth.uid();
  booking_ref uuid;
  dispute_ref uuid;
  replaces_ref uuid;
  reason_text text;
  input_cents integer;
  remaining integer;
  reviewed_cents integer;
  intended_outcome text;
  money_outcome text;
  canonical_intent jsonb;
  booking public.bookings;
  payment public.payments;
  earning public.barber_earnings;
  dispute public.disputes;
  cancellation private.booking_cancellations;
  prior private.admin_financial_operations;
  op private.admin_financial_operations;
  repair boolean := false;
begin
  perform private.require_active_dashboard_admin();
  if jsonb_typeof(p_intent) is distinct from 'object' then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = '_request';
  end if;
  reason_text := regexp_replace(p_intent->>'reason', '^[[:space:]]+|[[:space:]]+$', '', 'g');
  if jsonb_typeof(p_intent->'reason') is distinct from 'string' or nullif(reason_text, '') is null then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'reason';
  end if;
  booking_ref := private.admin_booking_uuid(p_intent->>'bookingId', 'bookingId');
  dispute_ref := private.admin_booking_uuid(p_intent->>'disputeId', 'disputeId');
  replaces_ref := private.admin_booking_uuid(p_intent->>'replacesOperationId', 'replacesOperationId');
  if (booking_ref is null) = (dispute_ref is null) then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = '_request';
  end if;
  if jsonb_typeof(p_intent->'reviewedRefundedCents') is distinct from 'number'
    or not pg_input_is_valid(p_intent->>'reviewedRefundedCents', 'integer')
  then raise sqlstate 'PT422' using message = 'validation_failed', detail = 'reviewedRefundedCents'; end if;
  reviewed_cents := (p_intent->>'reviewedRefundedCents')::integer;
  if p_intent ? 'refundCents' then
    if jsonb_typeof(p_intent->'refundCents') <> 'number'
      or not pg_input_is_valid(p_intent->>'refundCents', 'integer')
    then raise sqlstate 'PT422' using message = 'validation_failed', detail = 'refundCents'; end if;
    input_cents := (p_intent->>'refundCents')::integer;
  end if;
  intended_outcome := p_intent->>'outcome';
  money_outcome := case when intended_outcome = 'resolved_operational'
    then p_intent->>'financialOutcome' else intended_outcome end;
  if dispute_ref is not null then
    if money_outcome is null
      or money_outcome not in ('resolved_client_refund','resolved_partial_refund','resolved_barber_paid')
      or (intended_outcome <> 'resolved_operational' and p_intent ? 'financialOutcome')
    then raise sqlstate 'PT422' using message = 'validation_failed', detail = 'outcome'; end if;
    if (money_outcome = 'resolved_partial_refund') <> (input_cents is not null) then
      raise sqlstate 'PT422' using message = 'validation_failed', detail = 'refundCents';
    end if;
    select booking_id into booking_ref from public.disputes where id = dispute_ref;
    if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  elsif input_cents is null or intended_outcome is not null or p_intent ? 'financialOutcome' then
    raise sqlstate 'PT422' using message = 'validation_failed', detail = 'refundCents';
  end if;

  booking := private.lock_booking_for_completion(booking_ref, null);
  if booking.id is null then
    if not exists (select from public.bookings where id = booking_ref) then
      raise sqlstate 'PT404' using message = 'not_found';
    end if;
    raise sqlstate 'PT409' using message = 'refund_not_eligible';
  end if;
  canonical_intent := jsonb_strip_nulls(jsonb_build_object(
    'disputeId', dispute_ref, 'refundCents', input_cents, 'reason', reason_text,
    'outcome', intended_outcome, 'financialOutcome', money_outcome,
    'reviewedRefundedCents', reviewed_cents, 'replacesOperationId', replaces_ref
  ));
  select * into op from private.admin_financial_operations
    where booking_id = booking.id and actor_id = admin_id and intent = canonical_intent
    order by created_at desc, id desc limit 1;
  if found then return private.admin_financial_receipt(op); end if;

  if dispute_ref is not null then
    select * into strict dispute from public.disputes where id = dispute_ref for update;
    if dispute.status not in ('open','under_review') then
      raise sqlstate 'PT409' using message = 'dispute_already_resolved';
    end if;
    if booking.status <> 'disputed' then
      raise sqlstate 'PT409' using message = 'refund_not_eligible';
    end if;
  elsif booking.status not in ('completed','admin_resolved','cancelled') or exists (
    select from public.disputes where booking_id = booking.id and status in ('open','under_review')
  ) then
    raise sqlstate 'PT409' using message = 'refund_not_eligible';
  end if;

  payment := private.earning_capture(booking);
  select * into earning from public.barber_earnings where booking_id = booking.id for update;
  if earning.id is null or earning.barber_id <> booking.barber_id
    or earning.status not in ('pending','available')
    or (dispute_ref is not null and (earning.status <> 'pending' or earning.available_at is not null))
    or payment.status = 'disputed' or payment.stripe_payment_intent_id is null
  then raise sqlstate 'PT409' using message = 'refund_not_eligible'; end if;

  if booking.status = 'cancelled' then
    select * into cancellation from private.booking_cancellations where booking_id = booking.id;
    if cancellation.payment_id is distinct from payment.id or cancellation.status = 'pending' then
      raise sqlstate 'PT409' using message = 'refund_not_eligible';
    end if;
  end if;

  if replaces_ref is not null then
    select * into prior from private.admin_financial_operations where id = replaces_ref;
    if found then
      if prior.booking_id <> booking.id or prior.payment_id <> payment.id or prior.state <> 'failed'
        or prior.dispute_id is distinct from dispute_ref or prior.outcome::text is distinct from intended_outcome
        or prior.financial_outcome::text is distinct from money_outcome
        or not exists (select from private.stripe_refund_mappings m
          where m.operation_id = prior.id and m.provider_status in ('failed','canceled'))
      then raise sqlstate 'PT409' using message = 'refund_not_eligible'; end if;
      repair := prior.cancellation_repair;
    elsif cancellation.status = 'failed' and replaces_ref = booking.id and exists (
      select from private.stripe_refund_mappings m where m.operation_id = booking.id
        and m.payment_id = payment.id and m.is_cancellation and m.provider_status in ('failed','canceled')
    ) then
      repair := true;
    else
      raise sqlstate 'PT409' using message = 'refund_not_eligible';
    end if;
    if exists (select from private.admin_financial_operations where replaces_id = replaces_ref) then
      raise sqlstate 'PT409' using message = 'refund_not_eligible';
    end if;
  end if;

  if private.admin_financial_hold(booking.id, replaces_ref)
    or private.external_payment_review_hold(booking.id, repair)
    or exists (select from private.stripe_refund_mappings
      where payment_id = payment.id and provider_status in ('pending','requires_action'))
    or (cancellation.status = 'failed' and not repair)
  then raise sqlstate 'PT409' using message = 'refund_not_eligible'; end if;
  if payment.refunded_cents <> reviewed_cents then
    raise sqlstate 'PT409' using message = 'refund_review_changed';
  end if;

  remaining := payment.gross_cents - payment.refunded_cents;
  if money_outcome = 'resolved_client_refund' then input_cents := remaining;
  elsif money_outcome = 'resolved_barber_paid' then
    if payment.refunded_cents <> 0 then raise sqlstate 'PT409' using message = 'refund_not_eligible'; end if;
    input_cents := 0;
  end if;
  if remaining <= 0 or (input_cents <= 0 and money_outcome is distinct from 'resolved_barber_paid')
    or input_cents > remaining
    or (money_outcome = 'resolved_partial_refund' and input_cents >= remaining)
    or (prior.id is not null and prior.refund_cents <> input_cents)
    or (repair and input_cents <> cancellation.refund_cents)
  then raise sqlstate 'PT422' using message = 'validation_failed', detail = 'refundCents'; end if;

  insert into private.admin_financial_operations (
    booking_id, payment_id, dispute_id, actor_id, reason, intent, outcome, financial_outcome,
    refund_cents, refunded_before, cancellation, cancellation_repair, replaces_id, booking_before, earning_before
  ) values (
    booking.id, payment.id, dispute_ref, admin_id, reason_text, canonical_intent,
    intended_outcome::public.dispute_status, money_outcome::public.dispute_status, input_cents,
    payment.refunded_cents, booking.status = 'cancelled', repair, replaces_ref, booking.status,
    coalesce(prior.earning_before, earning.status)
  ) returning * into op;
  insert into public.audit_logs (actor_id, actor_role, action, entity_type, entity_id, reason, new_value)
  values (admin_id, 'admin', 'admin.financial_operation_authorized', 'admin_financial_operations',
    op.id, reason_text, jsonb_build_object('bookingId', booking.id, 'disputeId', dispute_ref,
      'outcome', op.outcome, 'financialOutcome', op.financial_outcome,
      'capturedCents', payment.gross_cents, 'refundedBeforeCents', op.refunded_before,
      'refundCents', op.refund_cents, 'replacesOperationId', replaces_ref));
  return private.admin_financial_receipt(op);
end
$$;

create function public.claim_admin_financial_operations(p_operation_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  config jsonb;
  jobs jsonb;
begin
  perform private.require_stripe_worker();
  select value into strict config from private.platform_config where key = 'stripe_webhook_worker';
  with due as (
    select id from private.admin_financial_operations
    where state in ('pending','correction_due') and due_at <= statement_timestamp()
      and (p_operation_id is null or id = p_operation_id)
    order by due_at, id limit (config->>'batchSize')::integer for update skip locked
  ), claimed as (
    update private.admin_financial_operations op
      set first_claimed_at = coalesce(op.first_claimed_at, statement_timestamp()),
        claim_id = gen_random_uuid(),
        due_at = statement_timestamp() + make_interval(mins => (config->'retryMinutes'->>0)::integer)
      from due where op.id = due.id returning op.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'operationId', op.id, 'claimId', op.claim_id, 'refundCents', op.refund_cents,
    'refundedBeforeCents', op.refunded_before, 'capturedCents', p.gross_cents,
    'originalCommissionCents', p.commission_cents, 'cancellation', op.cancellation,
    'chargeId', p.stripe_charge_id, 'intentId', p.stripe_payment_intent_id,
    'refundId', m.stripe_refund_id, 'failedRefundId', previous.stripe_refund_id,
    'correction', op.state = 'correction_due',
    -- Stripe can prune API v1 keys after 24 hours. Old attempts are lookup-only.
    'createBefore', op.first_claimed_at + interval '24 hours'
  )), '[]'::jsonb) into jobs
  from claimed op join public.payments p on p.id = op.payment_id
    left join private.stripe_refund_mappings m on m.operation_id = op.id
    left join private.stripe_refund_mappings previous on previous.operation_id = op.replaces_id;
  return jsonb_build_object('jobs', jobs, 'concurrency', config->'concurrency');
end
$$;

create function private.record_admin_financial_review(
  op private.admin_financial_operations, p_reason text, p_fact jsonb
) returns jsonb language plpgsql set search_path = '' as $$
begin
  update private.admin_financial_operations set state = 'review', due_at = null, claim_id = null
    where id = op.id returning * into op;
  insert into public.audit_logs(action, entity_type, entity_id, reason, new_value)
    values ('admin.financial_operation_review', 'admin_financial_operations',
      op.id, p_reason, p_fact);
  return private.admin_financial_receipt(op);
end
$$;

create function public.finish_admin_financial_operation(
  p_operation_id uuid, p_claim_id uuid, p_fact jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  op private.admin_financial_operations;
  booking public.bookings;
  payment public.payments;
  earning public.barber_earnings;
  dispute public.disputes;
  provider_status text;
  refund_id text;
  refunded integer;
  mapped_total integer;
  barber_net integer;
  commission integer;
  fee integer;
  platform_net integer;
  target_booking public.booking_status;
  target_earning public.earning_status;
  at_time timestamptz;
  audit_id uuid;
  amounts jsonb;
  settled_receipt jsonb;
  correcting boolean;
  safe_to_apply boolean;
begin
  perform private.require_stripe_worker();
  select * into op from private.admin_financial_operations where id = p_operation_id;
  if not found then raise sqlstate 'PT404' using message = 'not_found'; end if;
  booking := private.lock_booking_for_completion(op.booking_id, null);
  if booking.id is null then
    raise sqlstate 'PT409' using message = 'refund_not_eligible';
  end if;
  select * into strict payment from public.payments where id = op.payment_id for update;
  select * into strict earning from public.barber_earnings where booking_id = op.booking_id for update;
  select * into strict op from private.admin_financial_operations where id = p_operation_id for update;
  if op.claim_id is null or op.claim_id is distinct from p_claim_id or op.state not in ('pending','correction_due')
  then return private.admin_financial_receipt(op); end if;

  if p_fact is null then
    update private.admin_financial_operations set claim_id = null where id = op.id;
    return private.admin_financial_receipt(op);
  end if;
  if p_fact = '{"review":true}'::jsonb then
    return private.record_admin_financial_review(op, 'provider_reconciliation_required', null);
  end if;
  provider_status := p_fact->>'status';
  refund_id := p_fact->>'refundId';
  refunded := (p_fact->>'refundedCents')::integer;
  barber_net := (p_fact->>'barberNetCents')::integer;
  commission := (p_fact->>'platformRetainedCents')::integer;
  fee := (p_fact->>'retainedProcessingFeeCents')::integer;
  platform_net := (p_fact->>'platformAfterProcessingCents')::integer;
  if not coalesce(
    provider_status in ('pending','requires_action','succeeded','failed','canceled')
    and (case when op.refund_cents = 0 then refund_id is null and provider_status = 'succeeded'
      else refund_id ~ '^re_[A-Za-z0-9]+$' end)
    and refunded between 0 and payment.gross_cents
    and barber_net >= 0 and commission >= 0 and fee >= 0
    and barber_net::bigint + commission + refunded = payment.gross_cents
    and platform_net::bigint + fee = commission
    and (not op.cancellation or commission = 0), false
  ) then raise check_violation using message = 'invalid_financial_fact'; end if;

  correcting := op.state = 'correction_due';
  if correcting and provider_status not in ('failed','canceled') then
    -- Current Stripe observation supersedes an older failure notification.
    if provider_status = 'succeeded' then
      update private.admin_financial_operations set state = 'succeeded', due_at = null, claim_id = null
        where id = op.id returning * into op;
    end if;
    return private.admin_financial_receipt(op);
  end if;

  if op.refund_cents > 0 then
    insert into private.stripe_refund_mappings (
      operation_id, payment_id, stripe_refund_id, amount_cents, provider_status, is_cancellation
    ) values (op.id, payment.id, refund_id, op.refund_cents, provider_status, op.cancellation)
    on conflict (operation_id) do update set provider_status = excluded.provider_status
      where stripe_refund_mappings.stripe_refund_id = excluded.stripe_refund_id;
    if not found then raise check_violation using message = 'refund_identity_changed'; end if;
  end if;

  if provider_status in ('pending','requires_action') then
    update private.admin_financial_operations set claim_id = null where id = op.id;
    return private.admin_financial_receipt(op);
  end if;

  if op.dispute_id is not null then
    select * into strict dispute from public.disputes where id = op.dispute_id for update;
  end if;
  at_time := clock_timestamp();
  select coalesce(sum(m.amount_cents), 0)::integer into mapped_total from private.stripe_refund_mappings m
    where m.payment_id = payment.id and m.provider_status = 'succeeded';
  amounts := jsonb_build_object('operationId', op.id, 'bookingId', booking.id,
    'refundCents', op.refund_cents, 'refundedCents', refunded,
    'capturedCents', payment.gross_cents, 'barberNetCents', barber_net,
    'platformRetainedCents', commission, 'retainedProcessingFeeCents', fee,
    'platformAfterProcessingCents', platform_net);
  if provider_status in ('failed','canceled') and not correcting then
    update private.admin_financial_operations set state = 'failed', due_at = null, claim_id = null
      where id = op.id returning * into op;
    insert into public.audit_logs(actor_id, actor_role, action, entity_type, entity_id, reason, new_value)
      values (op.actor_id, 'admin', 'admin.refund_failed', 'admin_financial_operations',
        op.id, op.reason, amounts || jsonb_build_object('providerStatus', provider_status));
    return private.admin_financial_receipt(op);
  end if;

  if mapped_total <> refunded then
    -- An unrelated refund cannot close this case. The verified Stripe total is
    -- still recorded for reconciliation, with escrow remaining held.
    update public.payments set refunded_cents = refunded,
      status = case when status = 'disputed' then status when refunded = gross_cents then 'refunded'::public.payment_status
        when refunded = 0 then 'captured'::public.payment_status else 'partially_refunded'::public.payment_status end
    where id = payment.id;
    return private.record_admin_financial_review(op, 'refund_total_mismatch', amounts);
  end if;

  if correcting then
    safe_to_apply := earning.status in ('pending','available','reversed')
      and op.receipt is not null
      and booking.status::text = op.receipt->>'bookingStatus'
      and (op.dispute_id is null or (dispute.status = op.outcome and dispute.resolved_at = op.settled_at))
      and not exists (select from private.admin_financial_operations later
        where later.booking_id = booking.id and (later.created_at, later.id) > (op.created_at, op.id)
          and later.state in ('pending','succeeded','correction_due','review'));
  else
    safe_to_apply := earning.status in ('pending','available')
      and booking.status = op.booking_before
      and payment.refunded_cents = op.refunded_before
      and refunded = op.refunded_before + op.refund_cents
      and p_fact->>'chargeDisputed' = 'false'
      and (op.dispute_id is null or dispute.status in ('open','under_review'))
      and not private.external_payment_review_hold(booking.id, op.cancellation_repair);
  end if;

  update public.payments set refunded_cents = refunded,
    status = case when status = 'disputed' then status when refunded = gross_cents then 'refunded'::public.payment_status
      when refunded = 0 then 'captured'::public.payment_status else 'partially_refunded'::public.payment_status end
    where id = payment.id;
  if not coalesce(safe_to_apply, false) then
    return private.record_admin_financial_review(op, 'settlement_state_changed', amounts);
  end if;

  if correcting then
    target_booking := op.booking_before;
    target_earning := 'pending';
    if op.dispute_id is not null then
      update public.disputes set status = 'under_review', resolved_at = null where id = op.dispute_id;
    end if;
    if op.cancellation_repair then
      update private.booking_cancellations set status = 'failed', due_at = null where booking_id = booking.id;
    end if;
  else
    target_booking := case
      when op.cancellation then 'cancelled'::public.booking_status
      when refunded = payment.gross_cents then 'refunded'::public.booking_status
      when op.dispute_id is not null then 'admin_resolved'::public.booking_status
      else booking.status end;
    target_earning := case
      when refunded = payment.gross_cents then 'reversed'::public.earning_status
      when op.dispute_id is not null or op.cancellation_repair then 'available'::public.earning_status
      else op.earning_before end;
    if op.dispute_id is not null then
      update public.disputes set status = op.outcome, resolved_at = at_time where id = op.dispute_id;
    end if;
    if op.cancellation_repair then
      update private.booking_cancellations set status = 'succeeded', due_at = null, admin_replacement_id = op.id
        where booking_id = booking.id;
    end if;
  end if;

  update public.barber_earnings set status = target_earning, barber_net_cents = barber_net,
    commission_cents = commission,
    available_at = case when target_earning = 'available' then coalesce(earning.available_at, at_time) end
    where id = earning.id;
  if target_booking is distinct from booking.status then
    update public.bookings set status = target_booking where id = booking.id;
    insert into public.booking_status_history(booking_id, from_status, to_status, actor_id, actor_role,
      reason, created_at, updated_at)
      values (booking.id, booking.status, target_booking,
        case when not correcting then op.actor_id end,
        case when not correcting then 'admin'::public.user_role end,
        case when correcting then 'RULE-ADMIN-REFUND-RECONCILIATION' else op.reason end, at_time, at_time);
  end if;
  insert into public.audit_logs(actor_id, actor_role, action, entity_type, entity_id, reason, previous_value, new_value)
  values (case when not correcting then op.actor_id end,
    case when not correcting then 'admin'::public.user_role end,
    case when correcting then 'admin.refund_corrected' when op.dispute_id is not null then 'admin.dispute_resolved'
      else 'admin.refund_issued' end,
    case when op.dispute_id is not null then 'disputes' else 'bookings' end,
    coalesce(op.dispute_id, booking.id),
    case when correcting then 'RULE-ADMIN-REFUND-RECONCILIATION' else op.reason end,
    jsonb_build_object('bookingStatus', booking.status, 'disputeStatus', dispute.status,
      'earningStatus', earning.status, 'refundedCents', payment.refunded_cents,
      'barberNetCents', earning.barber_net_cents, 'platformRetainedCents', earning.commission_cents),
    amounts || jsonb_build_object('bookingStatus', target_booking, 'outcome', op.outcome,
      'financialOutcome', op.financial_outcome, 'earningStatus', target_earning,
      'resolvedAt', case when op.dispute_id is not null and not correcting then at_time end))
  returning id into audit_id;
  if target_earning = 'available' and earning.status <> 'available' then
    insert into public.audit_logs(action, entity_type, entity_id, reason, previous_value, new_value)
      values ('earning.released', 'barber_earnings', earning.id,
        case when op.cancellation then 'cancellation_refund' else 'admin_dispute_settlement' end,
        jsonb_build_object('status', earning.status), jsonb_build_object('status', target_earning,
          'barberNetCents', barber_net, 'availableAt', at_time));
  end if;
  if correcting then
    update private.admin_financial_operations set state = 'failed', due_at = null, claim_id = null
      where id = op.id returning * into op;
  else
    settled_receipt := amounts || jsonb_build_object('auditLogId', audit_id, 'earningStatus', target_earning,
      'bookingStatus', target_booking) ||
      case when op.dispute_id is not null then jsonb_build_object(
        'disputeId', op.dispute_id, 'status', op.outcome, 'financialOutcome', op.financial_outcome, 'resolvedAt', at_time)
      else jsonb_build_object('refundId', refund_id, 'remainingRefundableCents', payment.gross_cents - refunded) end;
    update private.admin_financial_operations set state = 'succeeded', due_at = null, claim_id = null,
      settled_at = at_time, receipt = settled_receipt
      where id = op.id returning * into op;
  end if;
  return private.admin_financial_receipt(op);
end
$$;

-- Route signed Stripe changes for known operations to their owning settlement.
-- Keep unowned events in the existing financial review handler.
create or replace function public.record_booking_cancellation_refund(
  p_booking_id uuid, p_intent text, p_charge text, p_refund text, p_provider_status text, p_amount integer
) returns text language plpgsql security definer set search_path = '' as $$
declare
  payment public.payments;
  replacement_status text;
begin
  perform private.require_stripe_worker();
  payment := private.lock_stripe_financial_payment(p_intent);
  -- A cancellation worker may still return the original failure after an
  -- admin replacement commits. It cannot overwrite the new settlement.
  select c.status into replacement_status from private.booking_cancellations c
    join private.stripe_refund_mappings m on m.operation_id = c.booking_id and m.payment_id = c.payment_id
    where c.booking_id = p_booking_id and c.payment_id = payment.id
      and payment.stripe_charge_id = p_charge and c.refund_cents = p_amount
      and c.admin_replacement_id is not null and m.stripe_refund_id = p_refund;
  if found then return replacement_status; end if;
  return private.apply_booking_cancellation_refund(p_booking_id, p_intent, p_charge, p_refund, p_provider_status, p_amount);
end
$$;

alter function private.apply_stripe_charge_review(private.stripe_financial_events,jsonb)
  rename to apply_stripe_charge_review_before_admin;

create function private.apply_stripe_charge_review(p_event private.stripe_financial_events, p_fact jsonb)
returns text language plpgsql set search_path = '' as $$
declare
  payment public.payments;
  op private.admin_financial_operations;
  refund jsonb;
  remaining jsonb := '[]'::jsonb;
  applied boolean := false;
  previous_outcome text;
begin
  if p_event.event_type <> 'charge.refunded' then
    return private.apply_stripe_charge_review_before_admin(p_event, p_fact);
  end if;
  payment := private.lock_stripe_financial_payment(p_fact->>'intentId');
  if payment.id is null or payment.stripe_charge_id is distinct from p_fact->>'chargeId' then
    return private.apply_stripe_charge_review_before_admin(p_event, p_fact);
  end if;
  for refund in select value from jsonb_array_elements(p_fact->'refunds')
  loop
    select op_row.* into op from private.admin_financial_operations op_row
    left join private.stripe_refund_mappings m on m.operation_id = op_row.id
    where op_row.payment_id = payment.id and op_row.refund_cents = (refund->>'amount_cents')::integer
      and (m.stripe_refund_id = refund->>'id' or
        (m.operation_id is null and op_row.id::text = refund->>'admin_operation_id'))
    for update of op_row;
    if found then
      if op.state = 'succeeded' and refund->>'status' in ('failed','canceled') then
        update private.admin_financial_operations set state = 'correction_due',
          due_at = statement_timestamp(), claim_id = null where id = op.id;
        applied := true;
      elsif op.state = 'pending' and op.claim_id is null
        and refund->>'status' in ('succeeded','failed','canceled') then
        update private.admin_financial_operations set due_at = statement_timestamp() where id = op.id;
        applied := true;
      end if;
    elsif not exists (
      select from private.booking_cancellations c join private.stripe_refund_mappings original
        on original.operation_id = c.booking_id and original.payment_id = c.payment_id
      where c.payment_id = payment.id and c.admin_replacement_id is not null
        and original.stripe_refund_id = refund->>'id'
        and original.provider_status = refund->>'status'
        and original.provider_status in ('failed','canceled')
    ) then
      remaining := remaining || jsonb_build_array(refund);
    end if;
  end loop;
  previous_outcome := private.apply_stripe_charge_review_before_admin(
    p_event, jsonb_set(p_fact, '{refunds}', remaining));
  return case when applied and previous_outcome = 'unchanged' then 'applied' else previous_outcome end;
end
$$;

revoke all on function
  private.admin_financial_hold(uuid, uuid), private.external_payment_review_hold(uuid, boolean),
  private.admin_financial_receipt(private.admin_financial_operations),
  private.record_admin_financial_review(private.admin_financial_operations, text, jsonb),
  private.apply_stripe_charge_review(private.stripe_financial_events, jsonb),
  public.authorize_admin_financial_operation(jsonb), public.claim_admin_financial_operations(uuid),
  public.finish_admin_financial_operation(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.authorize_admin_financial_operation(jsonb) to authenticated;
grant execute on function public.claim_admin_financial_operations(uuid),
  public.finish_admin_financial_operation(uuid, uuid, jsonb) to service_role;

commit;
