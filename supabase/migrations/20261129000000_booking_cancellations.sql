-- P3-T07. Cancellation owns the booking transaction and persists refund work.
begin;

create table private.booking_cancellations (
  booking_id uuid primary key references public.bookings(id) on delete restrict,
  payment_id uuid not null unique references public.payments(id) on delete restrict,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  confirmed_at timestamptz not null,
  rule_applied text not null check (rule_applied in ('RULE-CANCEL-02','RULE-CANCEL-03','RULE-CANCEL-04')),
  refund_cents integer not null check (refund_cents > 0),
  inconvenience_cents integer not null check (inconvenience_cents >= 0),
  status text not null default 'pending' check (status in ('pending','succeeded','failed')),
  due_at timestamptz default clock_timestamp()
);
alter table private.booking_cancellations enable row level security;
revoke all on private.booking_cancellations from public,anon,authenticated,service_role;
create index booking_cancellations_due_idx on private.booking_cancellations(due_at,booking_id)
  where due_at is not null;

alter table public.barber_reliability_events
  add column cancellation_offence boolean not null default false;
create unique index barber_cancellation_offence_per_booking
  on public.barber_reliability_events(booking_id) where cancellation_offence;

alter table private.stripe_payment_reviews drop constraint stripe_payment_reviews_source_check;
alter table private.stripe_payment_reviews add constraint stripe_payment_reviews_source_check
  check (source in ('bank_dispute','unmatched_refund','cancellation_refund_failed'));

create function public.read_booking_cancellation_terms(p_booking_id uuid,p_actor_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  booking public.bookings;
  actor public.user_role;
  terms jsonb;
  evaluated_at timestamptz := clock_timestamp();
begin
  perform private.require_stripe_worker();
  select * into booking from public.bookings where id=p_booking_id;
  select role into actor from public.profiles where id=p_actor_id;
  if not coalesce(
    (actor='client' and booking.client_id=p_actor_id)
    or (actor='barber' and booking.barber_id=p_actor_id), false
  ) then raise insufficient_privilege using message='forbidden'; end if;
  if booking.status not in ('paid_confirmed','on_the_way','arrived')
    or private.has_stripe_payment_review_hold(booking.id)
    or exists(select from public.disputes where booking_id=booking.id and status in ('open','under_review'))
  then raise sqlstate 'PT409' using message='booking_not_cancellable'; end if;
  select jsonb_build_object(
    'actor',actor,'bookingType',booking.booking_type,
    'evaluatedAt',evaluated_at,'evaluatedAtMs',extract(epoch from evaluated_at)*1000,
    'scheduledAtMs',extract(epoch from r.scheduled_for)*1000,
    'lateCancellationHours',s.late_cancel_window_hours,'refundPct',s.cancellation_refund_pct,
    'capturedCents',p.gross_cents,'originalCommissionCents',booking.commission_cents,
    'retainedProcessingFeeCents',p.processing_fee_cents
  ) into terms
  from public.booking_requests r
  join private.booking_request_snapshots s on s.request_id=r.id
  join public.payments p on p.booking_request_id=r.id and p.booking_id=booking.id
  join private.payment_capture_events e on e.payment_id=p.id and e.booking_id=booking.id and e.outcome='captured'
  where r.id=booking.request_id and r.status='accepted' and p.status='captured'
    and p.refunded_cents=0 and p.gross_cents=booking.gross_cents and p.stripe_charge_id is not null;
  if terms is null then raise sqlstate 'PT409' using message='booking_not_cancellable'; end if;
  return terms;
end
$$;

create function public.record_booking_cancellation(
  p_booking_id uuid,p_actor_id uuid,p_evaluated_at timestamptz,
  p_rule text,p_refund_cents integer,p_inconvenience_cents integer
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  booking public.bookings;
  payment public.payments;
  earning public.barber_earnings;
  actor public.user_role;
  terms jsonb;
  recorded_at timestamptz := clock_timestamp();
  amounts jsonb;
begin
  perform private.require_stripe_worker();
  -- Follow request -> booking -> payment -> earning, including webhook paths.
  perform from public.booking_requests
    where id=(select request_id from public.bookings where id=p_booking_id) for update;
  select * into booking from public.bookings where id=p_booking_id for update;
  terms := public.read_booking_cancellation_terms(p_booking_id,p_actor_id);
  actor := (terms->>'actor')::public.user_role;
  payment := private.earning_capture(booking);
  select * into strict earning from public.barber_earnings where booking_id=booking.id for update;
  if earning.status <> 'pending' or p_evaluated_at > recorded_at or p_evaluated_at is null
    or p_rule not in ('RULE-CANCEL-02','RULE-CANCEL-03','RULE-CANCEL-04')
    or (p_rule='RULE-CANCEL-03' and actor <> 'client')
    or (p_rule='RULE-CANCEL-04' and actor <> 'barber')
    or p_refund_cents <= 0 or p_inconvenience_cents < 0
    or (p_rule <> 'RULE-CANCEL-03' and p_inconvenience_cents <> 0)
    or p_refund_cents::bigint + p_inconvenience_cents <> payment.gross_cents
  then raise sqlstate 'PT409' using message='booking_not_cancellable'; end if;

  insert into private.booking_cancellations
    (booking_id,payment_id,actor_id,confirmed_at,rule_applied,refund_cents,inconvenience_cents)
    values(booking.id,payment.id,p_actor_id,p_evaluated_at,p_rule,p_refund_cents,p_inconvenience_cents);
  update public.bookings set status='cancelled' where id=booking.id;
  insert into public.booking_status_history(booking_id,from_status,to_status,actor_id,actor_role,reason)
    values (booking.id,booking.status,'cancelled',p_actor_id,actor,p_rule);
  update public.barber_earnings set commission_cents=0,barber_net_cents=p_inconvenience_cents where id=earning.id;
  if p_rule='RULE-CANCEL-04' then
    insert into public.barber_reliability_events(barber_id,booking_id,created_at,cancellation_offence)
      values(booking.barber_id,booking.id,p_evaluated_at,true);
  end if;
  amounts := jsonb_build_object('bookingId',booking.id,'status','cancelled','ruleApplied',p_rule,
    'capturedCents',payment.gross_cents,'refundCents',p_refund_cents,
    'barberInconvenienceCents',p_inconvenience_cents,'platformRetainedCents',0);
  insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id,previous_value,new_value,reason)
    values(p_actor_id,actor,'booking.cancelled','bookings',booking.id,jsonb_build_object('status',booking.status),
      amounts || jsonb_build_object('retainedProcessingFeeCents',payment.processing_fee_cents,
        'platformAfterProcessingCents',-payment.processing_fee_cents,'refundStatus','pending'),p_rule);
  return amounts || jsonb_build_object('refundStatus','pending');
end
$$;

create function public.claim_booking_cancellation_refunds(p_booking_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  config jsonb;
  jobs jsonb;
begin
  perform private.require_stripe_worker();
  select value into strict config from private.platform_config where key='stripe_webhook_worker';
  with due as (
    select c.booking_id from private.booking_cancellations c
    where c.due_at <= statement_timestamp() and c.status='pending'
      and (p_booking_id is null or c.booking_id=p_booking_id)
    order by c.due_at,c.booking_id limit (config->>'batchSize')::integer for update skip locked
  ), claimed as (
    update private.booking_cancellations c
      set due_at=clock_timestamp()+make_interval(mins=>(config->'retryMinutes'->>0)::integer)
      from due where due.booking_id=c.booking_id returning c.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('bookingId',c.booking_id,'refundCents',c.refund_cents,
    'chargeId',p.stripe_charge_id,'intentId',p.stripe_payment_intent_id,'capturedCents',p.gross_cents,
    'refundId',m.stripe_refund_id)), '[]'::jsonb) into jobs
  from claimed c join public.payments p on p.id=c.payment_id
  left join private.stripe_refund_mappings m on m.operation_id=c.booking_id;
  return jsonb_build_object('jobs',jobs,'concurrency',config->'concurrency');
end
$$;

create function private.apply_booking_cancellation_refund(
  p_booking_id uuid,p_intent text,p_charge text,p_refund text,p_provider_status text,p_amount integer
) returns text language plpgsql set search_path='' as $$
declare
  payment public.payments;
  cancellation private.booking_cancellations;
  earning public.barber_earnings;
  mapping private.stripe_refund_mappings;
  result text;
begin
  payment := private.lock_stripe_financial_payment(p_intent);
  select * into cancellation from private.booking_cancellations
    where booking_id=p_booking_id and payment_id=payment.id for update;
  if not found or payment.stripe_charge_id is distinct from p_charge
    or cancellation.refund_cents is distinct from p_amount
  then return null; end if;
  select * into mapping from private.stripe_refund_mappings where operation_id=p_booking_id;
  if found and (mapping.stripe_refund_id is distinct from p_refund or not mapping.is_cancellation)
  then return null; end if;
  if cancellation.status='failed' or (
      cancellation.status='succeeded' and p_provider_status not in ('failed','canceled')
    ) then return cancellation.status; end if;
  insert into private.stripe_refund_mappings(operation_id,payment_id,stripe_refund_id,amount_cents,provider_status,is_cancellation)
    values(p_booking_id,payment.id,p_refund,p_amount,p_provider_status,true)
    on conflict(operation_id) do update set provider_status=excluded.provider_status;

  if p_provider_status='succeeded' then
    update public.payments set refunded_cents=greatest(refunded_cents,p_amount),
      status=case when status in ('disputed','refunded') then status
        when p_amount=payment.gross_cents then 'refunded'::public.payment_status
        else 'partially_refunded'::public.payment_status end
      where id=payment.id;
    select * into strict earning from public.barber_earnings where booking_id=p_booking_id for update;
    if cancellation.inconvenience_cents=0 then
      update public.barber_earnings set status='reversed' where id=earning.id and status='pending';
    elsif payment.status='captured' and not private.has_stripe_payment_review_hold(p_booking_id)
      and not exists (select from public.disputes where booking_id=p_booking_id and status in ('open','under_review')) then
      perform public.release_barber_earning(earning.id);
    end if;
    result := 'succeeded';
  elsif p_provider_status in ('failed','canceled') then
    perform private.record_stripe_payment_review(payment.id,'cancellation_refund_failed',p_refund,p_amount,p_provider_status);
    if cancellation.status='succeeded' then
      -- Stripe can report a late failure after success. Correct the amount
      -- and hold unpaid earnings. Payout recovery requires separate approval.
      update public.payments set refunded_cents=greatest(0,refunded_cents-p_amount),
        status=case when status='disputed' then status
          when refunded_cents<=p_amount then 'captured'::public.payment_status
          else 'partially_refunded'::public.payment_status end
        where id=payment.id;
      update public.barber_earnings set status='pending',available_at=null
        where booking_id=p_booking_id and status in ('available','reversed');
    end if;
    result := 'failed';
  else
    return 'pending';
  end if;
  update private.booking_cancellations set status=result,due_at=null where booking_id=p_booking_id;
  insert into public.audit_logs(action,entity_type,entity_id,reason,previous_value,new_value)
    values('booking.cancellation_refund','bookings',p_booking_id,cancellation.rule_applied,
      jsonb_build_object('refundStatus',cancellation.status),
      jsonb_build_object('refundStatus',result,'refundCents',p_amount,
        'barberInconvenienceCents',cancellation.inconvenience_cents,'platformRetainedCents',0,
        'retainedProcessingFeeCents',payment.processing_fee_cents,
        'platformAfterProcessingCents',-payment.processing_fee_cents));
  return result;
end
$$;

create function public.record_booking_cancellation_refund(
  p_booking_id uuid,p_intent text,p_charge text,p_refund text,p_provider_status text,p_amount integer
) returns text language plpgsql security definer set search_path='' as $$
begin
  perform private.require_stripe_worker();
  return private.apply_booking_cancellation_refund(p_booking_id,p_intent,p_charge,p_refund,p_provider_status,p_amount);
end
$$;

-- An approved cancellation can be recognised after interruption even before its
-- Stripe ID was saved. Bind it before the existing unmatched-refund review.
alter function private.apply_stripe_charge_review(private.stripe_financial_events,jsonb)
  rename to apply_stripe_charge_review_base;
create function private.apply_stripe_charge_review(p_event private.stripe_financial_events,p_fact jsonb)
returns text language plpgsql set search_path='' as $$
declare
  refund record;
begin
  if p_event.event_type='charge.refunded' then
    for refund in select * from jsonb_to_recordset(p_fact->'refunds')
      as r(id text,status text,amount_cents integer,cancellation_id text)
    loop
      if refund.cancellation_id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then
        perform private.apply_booking_cancellation_refund(refund.cancellation_id::uuid,
          p_fact->>'intentId',p_fact->>'chargeId',refund.id,refund.status,refund.amount_cents);
      end if;
    end loop;
  end if;
  return private.apply_stripe_charge_review_base(p_event,p_fact);
end
$$;

revoke all on function private.apply_booking_cancellation_refund(uuid,text,text,text,text,integer),
  private.apply_stripe_charge_review(private.stripe_financial_events,jsonb),
  public.read_booking_cancellation_terms(uuid,uuid),
  public.record_booking_cancellation(uuid,uuid,timestamptz,text,integer,integer),
  public.claim_booking_cancellation_refunds(uuid),
  public.record_booking_cancellation_refund(uuid,text,text,text,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.read_booking_cancellation_terms(uuid,uuid),
  public.record_booking_cancellation(uuid,uuid,timestamptz,text,integer,integer),
  public.claim_booking_cancellation_refunds(uuid),
  public.record_booking_cancellation_refund(uuid,text,text,text,text,integer)
  to service_role;

-- Keep the owner-only request RPC used by the current app and the existing
-- durable hold-release trigger. RULE-CANCEL-01 allocates zero captured cents.
create or replace function public.cancel_booking_request(p_request_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  caller uuid := private.require_booking_request_client();
  request public.booking_requests;
begin
  select * into request from public.booking_requests where id=p_request_id and client_id=caller for update;
  if not found then raise insufficient_privilege using message='forbidden'; end if;
  if request.status not in ('pending','cancelled') then
    raise sqlstate 'PT409' using message='request_not_pending';
  end if;
  if request.status='pending' then
    update public.booking_requests set status='cancelled' where id=request.id;
    insert into public.audit_logs(actor_id,actor_role,action,entity_type,entity_id,previous_value,new_value,reason)
      values(caller,'client','booking_request.cancelled','booking_requests',request.id,
        jsonb_build_object('status','pending'),
        jsonb_build_object('status','cancelled','capturedCents',0,'refundCents',0,'barberInconvenienceCents',0),
        'RULE-CANCEL-01');
  end if;
  return jsonb_build_object('requestId',request.id,'status','cancelled');
end
$$;
commit;
