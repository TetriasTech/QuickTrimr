begin;
insert into public.client_profiles(id) values (:'client'::uuid) on conflict do nothing;
insert into public.barber_profiles(id) values (:'barber'::uuid) on conflict do nothing;

create temporary table ledger_test (
  name text primary key, created_at timestamptz not null,
  request uuid not null default gen_random_uuid(), booking uuid default gen_random_uuid(),
  payment uuid not null default gen_random_uuid(), refund uuid default gen_random_uuid()
) on commit drop;
-- Creation date covers Sydney's 23-hour daylight-saving transition.
insert into ledger_test(name,created_at) values
  ('service','2026-10-03T14:00:00Z'),
  ('cancellation','2026-10-04T12:59:59.999999Z'),
  ('full','2026-10-04T05:00:00Z'),
  ('missing_fee','2026-10-04T04:00:00Z'),
  ('unmatched','2026-10-04T03:00:00Z'),
  ('before','2026-10-03T13:59:59.999999Z'),
  ('after','2026-10-04T13:00:00Z');
insert into ledger_test(name,created_at,booking) values ('hold','2026-10-04T02:00:00Z',null);
insert into ledger_test(name,created_at)
select 'tied-' || i,'2026-10-04T01:00:00Z' from generate_series(1,17) i;

insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,expires_at,created_at)
select request,:'client'::uuid,:'barber'::uuid,'scheduled',
  (case when booking is null then 'pending' else 'accepted' end)::public.request_status,
  created_at+interval '2 days',created_at+interval '1 hour',created_at
from ledger_test;
insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,
  service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents,created_at)
select booking,request,:'client'::uuid,:'barber'::uuid,'scheduled',
  (case name when 'cancellation' then 'cancelled' when 'full' then 'refunded' else 'completed' end)::public.booking_status,
  4503,20,4503,900,3603,created_at
from ledger_test where booking is not null;
insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,
  refunded_cents,stripe_payment_intent_id,stripe_charge_id,stripe_balance_transaction_id,processing_fee_cents,
  authorisation_expires_at,created_at)
select payment,request,booking,(case name when 'hold' then 'authorised' when 'cancellation' then 'partially_refunded'
  when 'before' then 'partially_refunded' when 'full' then 'refunded' else 'captured' end)::public.payment_status,
  4503,900,3603,case name when 'cancellation' then 3378 when 'full' then 4503 when 'before' then 2001 else 0 end,
  'pi_QA' || replace(payment::text,'-',''),
  case when name<>'hold' then 'ch_QA' || replace(payment::text,'-','') end,
  case when name not in ('hold','missing_fee') then 'txn_QA' || replace(payment::text,'-','') end,
  case when name not in ('hold','missing_fee') then 107 end,
  case when name='hold' then created_at+interval '1 hour' end,created_at
from ledger_test;

insert into private.payment_capture_events(payment_id,booking_id,outcome,created_at)
select payment,booking,'captured',created_at from ledger_test where booking is not null;

insert into private.stripe_refund_mappings(operation_id,payment_id,stripe_refund_id,amount_cents,provider_status,is_cancellation)
select refund,payment,'re_QA' || replace(refund::text,'-',''),
  case name when 'cancellation' then 3378 when 'before' then 2001 else 4503 end,'succeeded',name='cancellation'
from ledger_test where name in ('cancellation','full','before');

insert into private.booking_cancellations(booking_id,payment_id,actor_id,confirmed_at,rule_applied,refund_cents,inconvenience_cents,status,due_at)
select booking,payment,:'client'::uuid,created_at,'RULE-CANCEL-03',3378,1125,'succeeded',null
from ledger_test where name='cancellation';

insert into private.admin_financial_operations(id,booking_id,payment_id,actor_id,reason,intent,refund_cents,
  refunded_before,cancellation,cancellation_repair,booking_before,earning_before,state,due_at,settled_at,receipt)
select refund,booking,payment,:'admin'::uuid,'Synthetic approval','{}'::jsonb,
  case when name='full' then 4503 else 2001 end,0,false,false,'completed','available','succeeded',null,created_at,
  case when name='full'
    then jsonb_build_object('refundedCents',4503,'platformRetainedCents',0,'barberNetCents',0,'retainedProcessingFeeCents',107)
    else jsonb_build_object('refundedCents',2001,'platformRetainedCents',500,'barberNetCents',2002,'retainedProcessingFeeCents',107)
  end
from ledger_test where name in ('full','before');

insert into private.stripe_payment_reviews(payment_id,source,object_id,observed_cents,provider_status,created_at)
select payment,'unmatched_refund','re_ObservedQA' || replace(refund::text,'-',''),700,'pending',created_at
from ledger_test where name='unmatched';

insert into public.barber_earnings(booking_id,barber_id,status,gross_cents,commission_cents,barber_net_cents,created_at)
select booking,:'barber'::uuid,(case name when 'full' then 'reversed' when 'unmatched' then 'pending' else 'available' end)::public.earning_status,
  4503,case name when 'cancellation' then 0 when 'full' then 0 when 'before' then 500 else 900 end,
  case name when 'cancellation' then 1125 when 'full' then 0 when 'before' then 2002 else 3603 end,created_at
from ledger_test where booking is not null
on conflict(booking_id) do update set status=excluded.status,commission_cents=excluded.commission_cents,
  barber_net_cents=excluded.barber_net_cents,created_at=excluded.created_at;

select jsonb_object_agg(f.name,jsonb_build_object('booking',f.booking,'payment',f.payment,'refund',f.refund,'earning',e.id,
  'intent','pi_QA' || replace(f.payment::text,'-',''),'stripeRefund','re_QA' || replace(f.refund::text,'-','')))
from ledger_test f left join public.barber_earnings e on e.booking_id=f.booking;
commit;
