begin;
create temporary table test_payout_period on commit drop as
select candidate::date as first_week
from generate_series('2024-10-07'::timestamp,'1990-01-01'::timestamp,interval '-4 weeks') candidate
where not exists(select from private.payout_queue_runs r where r.week_start between candidate::date and candidate::date+14)
order by candidate desc limit 1;

create temporary table test_batches(
  name text primary key, reference uuid not null default gen_random_uuid(),
  status public.payout_status not null, week_start date, created_at timestamptz not null, expected bigint
) on commit drop;
insert into test_batches(name,status,week_start,created_at,expected)
select 'mixed','failed'::public.payout_status,first_week,first_week::timestamp,15000 from test_payout_period
union all select 'unknown','processing',first_week+7,(first_week+7)::timestamp,6000 from test_payout_period
union all select 'fallback_paid','paid',first_week+14,(first_week+14)::timestamp,1200 from test_payout_period;
insert into test_batches(name,status,created_at)
select 'legacy-'||index,'draft',first_week::timestamp at time zone 'Australia/Sydney'
from test_payout_period cross join generate_series(1,21) index;

insert into public.payout_batches(id,status,created_at)
select reference,status,created_at from test_batches;
insert into private.payout_queue_runs(week_start,scheduled_cutoff,schedule,minimum_cents,queued_at,batch_id,item_count,total_cents)
select t.week_start,private.payout_cutoff(t.week_start,c.value),c.value,1,t.created_at,t.reference,
  case when t.name='mixed' then 3 else 1 end,t.expected
from test_batches t cross join private.platform_config c where c.key='payout_schedule' and t.week_start is not null;

create temporary table test_obligations(
  name text primary key, batch_name text, barber_id uuid, amount integer, status public.payout_status,
  item uuid default gen_random_uuid(), booking uuid default gen_random_uuid(),
  request uuid default gen_random_uuid(), earning uuid default gen_random_uuid(), created_at timestamptz
) on commit drop;
insert into test_obligations(name,batch_name,barber_id,amount,status,created_at) values
  ('bank_confirmed','mixed',:'barber'::uuid,3600,'paid',now()-interval '12 days'),
  ('late_failure','mixed',:'other_a'::uuid,4000,'failed',now()-interval '10 days'),
  ('funded_pending','mixed',:'other_b'::uuid,5000,'processing',now()-interval '9 days'),
  ('uncertain','unknown',:'barber'::uuid,6000,'processing',now()-interval '8 days'),
  ('stale_paid','fallback_paid',:'barber'::uuid,1200,'paid',now()-interval '6 days'),
  ('first_hold',null,:'held_barber'::uuid,1500,null,now()-interval '5 days');
insert into public.client_profiles(id) values (:'client'::uuid) on conflict do nothing;
insert into public.barber_profiles(id)
select distinct barber_id from test_obligations on conflict do nothing;
insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,created_at)
select request,:'client'::uuid,barber_id,'scheduled','accepted',created_at,created_at
from test_obligations;
insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
  commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents,created_at)
select booking,request,:'client'::uuid,barber_id,'scheduled','completed',amount,0,amount,0,amount,created_at
from test_obligations;
insert into public.barber_earnings(id,booking_id,barber_id,status,gross_cents,commission_cents,barber_net_cents,created_at,available_at)
select t.earning,t.booking,t.barber_id,
  (case when t.batch_name is null then 'available' when t.name='bank_confirmed' then 'paid_out' else 'queued_for_payout' end)::public.earning_status,
  t.amount,0,t.amount,t.created_at,
  case when t.batch_name is null then (period.first_week::timestamp at time zone 'Australia/Sydney')-interval '1 day' else t.created_at end
from test_obligations t cross join test_payout_period period;

insert into public.payout_batch_items(id,batch_id,barber_id,status,barber_net_cents,created_at,updated_at)
select t.item,b.reference,t.barber_id,t.status,t.amount,t.created_at,t.created_at
from test_obligations t join test_batches b on b.name=t.batch_name;
insert into private.stripe_payout_earning_links(item_id,earning_id)
select item,earning from test_obligations where batch_name is not null;
insert into private.stripe_payout_attempts(item_id,operation,stripe_transfer_id,created_at)
select item,'transfer',case when name<>'uncertain' then 'tr_QA' || replace(item::text,'-','') end,created_at
from test_obligations where name in ('bank_confirmed','late_failure','funded_pending','uncertain');
insert into private.stripe_payout_mappings(stripe_payout_id,stripe_account_id,item_id,is_current,terminal_status)
select 'po_QA' || replace(t.item::text,'-',''),'acct_QA' || replace(t.barber_id::text,'-',''),t.item,true,
  case t.name when 'bank_confirmed' then 'paid' when 'late_failure' then 'failed' end
from test_obligations t where t.name in ('bank_confirmed','late_failure','funded_pending');
insert into private.stripe_payout_attempts(item_id,operation,stripe_payout_id,created_at)
select item,'bank_payout','po_QA' || replace(item::text,'-',''),created_at+interval '1 hour'
from test_obligations where name in ('bank_confirmed','late_failure','funded_pending');

insert into private.payout_processing(item_id,account_id,lease,due_at,reason,held_at,next_action,estimated_arrival,stripe_holding_deadline)
select t.item,'acct_QA' || replace(t.barber_id::text,'-',''),gen_random_uuid(),
  case when t.name in ('late_failure','uncertain') then now()+interval '1 day' end,
  case t.name when 'late_failure' then 'bank_payout_failed' when 'uncertain' then 'provider_outcome_unknown' end,
  case when t.name in ('late_failure','uncertain') then t.created_at end,
  case t.name when 'late_failure' then 'Verify returned funds and correct any bank restrictions in Stripe.'
    when 'uncertain' then 'Reconcile the saved attempt in Stripe.' end,
  case when t.name in ('funded_pending','late_failure') then now()+interval '3 days' end,
  case when t.name in ('funded_pending','late_failure') then now()+interval '10 days' end
from test_obligations t where t.name in ('late_failure','uncertain','funded_pending');
insert into private.payout_account_holds(barber_id,week_start,balance_cents,reason,next_action,opened_at)
select o.barber_id,p.first_week,o.amount,'Stripe Connect verification is required.',
  'Review and correct the account in Stripe.',o.created_at
from test_obligations o cross join test_payout_period p where o.name='first_hold';
insert into private.payout_costs(item_id,stripe_account_id,transaction_id,fee_cents)
select t.item,'acct_QA' || replace(t.barber_id::text,'-',''),'txn_QA' || replace(t.item::text,'-',''),120
from test_obligations t where t.name='bank_confirmed';
-- Earlier success and subsequent correction remain separately attributable.
insert into public.audit_logs(action,entity_type,entity_id,previous_value,new_value,created_at)
select 'payout.stripe_bank_reconciled','payout_batch_items',item,
  '{"status":"processing"}'::jsonb,'{"status":"paid"}'::jsonb,created_at-interval '1 hour'
from test_obligations where name='late_failure'
union all
select 'payout.stripe_bank_reconciled','payout_batch_items',item,
  '{"status":"paid"}'::jsonb,'{"status":"failed"}'::jsonb,created_at
from test_obligations where name='late_failure';
select jsonb_build_object('from',first_week,'to',first_week+14,
  'batches',(select jsonb_object_agg(name,reference) from test_batches),
  'obligations',(select jsonb_object_agg(name,jsonb_build_object('item',case when batch_name is not null then item end,
    'booking',booking,'earning',earning,'barber',barber_id)) from test_obligations))
from test_payout_period;
commit;
