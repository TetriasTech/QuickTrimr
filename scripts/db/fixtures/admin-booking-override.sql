begin;
insert into public.client_profiles (id) values (:'client'::uuid) on conflict do nothing;
insert into public.barber_profiles (id, service_area)
values (:'barber'::uuid, extensions.st_makepoint(151, -33)::extensions.geography) on conflict do nothing;

create temporary table override_fixture (
  name text primary key,
  booking_id uuid not null default gen_random_uuid(),
  request_id uuid not null default gen_random_uuid(),
  payment_id uuid not null default gen_random_uuid(),
  status public.booking_status not null default 'completed_by_barber',
  deadline timestamptz default now() - interval '1 hour'
) on commit drop;

insert into override_fixture (name, status)
select 'matrix-' || status, status from unnest(enum_range(null::public.booking_status)) status;
insert into override_fixture (name) values
  ('browser'), ('stale'), ('race-admin'), ('race-worker'), ('open'), ('under_review'),
  ('review-hold'), ('unverified'), ('refund'), ('earning-mismatch'), ('non-accepted'),
  ('admin-dispute');
insert into override_fixture (name, status) values
  ('unpublished', 'completion_prompt_sent'), ('wrong-proof', 'completion_prompt_sent'),
  ('race-final-worker', 'completion_prompt_sent');
insert into override_fixture (name, deadline) values
  ('future', now() + interval '1 hour'), ('no-deadline', null);

insert into public.booking_requests (id, client_id, barber_id, booking_type, status, scheduled_for)
select request_id, :'client'::uuid, :'barber'::uuid, 'scheduled',
  case when name = 'non-accepted' then 'declined'::public.request_status else 'accepted' end,
  now() - interval '1 day'
from override_fixture;

-- Keep isolated fixtures out of the recurring sweep. The deliberate worker RPC
-- still uses the real completion lock and persisted deadline.
insert into public.bookings (
  id, request_id, client_id, barber_id, booking_type, status,
  service_price_cents, commission_pct_snapshot, gross_cents, commission_cents, barber_net_cents,
  client_respond_by, completion_retry_after
)
select booking_id, request_id, :'client'::uuid, :'barber'::uuid, 'scheduled',
  status, 4503, 20, 4503, 900, 3603, deadline, now() + interval '1 day'
from override_fixture;

insert into public.payments (
  id, booking_request_id, booking_id, status, gross_cents, refunded_cents,
  commission_cents, barber_net_cents, stripe_payment_intent_id, stripe_charge_id,
  stripe_balance_transaction_id, processing_fee_cents
)
select payment_id, request_id, booking_id,
  case when name = 'refund' then 'partially_refunded'::public.payment_status else 'captured' end,
  4503, case when name = 'refund' then 1000 else 0 end, 900, 3603,
  'pi_QA' || replace(payment_id::text, '-', ''),
  'ch_QA' || replace(payment_id::text, '-', ''),
  'txn_QA' || replace(payment_id::text, '-', ''), 100
from override_fixture;

insert into private.payment_capture_events (payment_id, booking_id, outcome)
select payment_id, booking_id, 'captured' from override_fixture where name <> 'unverified';
insert into public.barber_earnings (booking_id, barber_id, status, gross_cents, commission_cents, barber_net_cents)
select booking_id, :'barber'::uuid, 'pending', 4503, 900, 3603
from override_fixture where name = 'unverified'
on conflict (booking_id) do nothing;
update public.barber_earnings e set commission_cents = 901, barber_net_cents = 3602
from override_fixture f where e.booking_id = f.booking_id and f.name = 'earning-mismatch';

insert into public.disputes (booking_id, status, reason_category, description)
select booking_id, name::public.dispute_status, 'service_not_delivered', 'Synthetic QA dispute'
from override_fixture where name in ('open', 'under_review');

insert into private.stripe_payment_reviews (payment_id, source, object_id, observed_cents, provider_status)
select payment_id, 'bank_dispute', 'du_QA' || replace(payment_id::text, '-', ''), 4503, 'needs_response'
from override_fixture where name = 'review-hold';

with history as (
  insert into public.booking_status_history (booking_id, from_status, to_status, reason, created_at)
  select booking_id, 'paid_confirmed', 'completion_prompt_sent', 'RULE-COMPLETE-04',
    deadline - interval '1 hour'
  from override_fixture where name in ('matrix-completion_prompt_sent', 'race-final-worker', 'wrong-proof')
  returning id, booking_id, created_at
)
insert into private.booking_final_prompt_events (booking_id, client_id, status_history_id, published_at, client_respond_by)
select h.booking_id, :'client'::uuid, h.id, h.created_at,
  case when f.name = 'wrong-proof' then f.deadline + interval '1 minute' else f.deadline end
from history h join override_fixture f using (booking_id);

select jsonb_object_agg(name, booking_id) from override_fixture;
commit;
