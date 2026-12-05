begin;
insert into public.client_profiles (id, display_name, mobile)
values (:'client'::uuid, 'Synthetic Dispute Customer', '+61400000000')
on conflict (id) do update set display_name = excluded.display_name, mobile = excluded.mobile;
insert into public.barber_profiles (id, display_name, service_area)
values (:'barber'::uuid, 'Synthetic Dispute Barber',
  extensions.st_makepoint(151, -33)::extensions.geography)
on conflict (id) do update set display_name = excluded.display_name, service_area = excluded.service_area;

create temporary table dispute_fixture (
  position integer primary key,
  id uuid not null default gen_random_uuid(),
  booking_id uuid not null default gen_random_uuid(),
  request_id uuid not null default gen_random_uuid(),
  status public.dispute_status not null,
  created_at timestamptz not null
) on commit drop;

-- Prefix the active queue even when this verifier has run before. Ties exercise
-- the reference sort. Place the two closed fixtures at the top of their group.
with edge as (
  select least(now() - interval '3 days', min(created_at)) - interval '1 day' as oldest
  from public.disputes where status in ('open', 'under_review')
)
insert into dispute_fixture (position, status, created_at)
select item,
  case when item % 2 = 0 then 'under_review'::public.dispute_status else 'open' end,
  oldest + make_interval(mins => (item + 1) / 2)
from edge cross join generate_series(1, 22) item;

with edge as (
  select greatest(now() - interval '1 minute', max(created_at)) + interval '1 second' as newest
  from public.disputes where status not in ('open', 'under_review')
)
insert into dispute_fixture (position, status, created_at)
select n, 'resolved_partial_refund', newest from edge cross join generate_series(23, 24) n;

insert into public.booking_requests (id, client_id, barber_id, booking_type, status, scheduled_for, created_at)
select request_id, :'client'::uuid, :'barber'::uuid, 'scheduled', 'accepted',
  created_at - interval '2 hours', created_at - interval '1 day'
from dispute_fixture;

insert into public.bookings (
  id, request_id, client_id, barber_id, booking_type, status,
  service_price_cents, commission_pct_snapshot, gross_cents, commission_cents, barber_net_cents, created_at
)
select booking_id, request_id, :'client'::uuid, :'barber'::uuid, 'scheduled',
  case when position <= 22 then 'disputed'::public.booking_status else 'admin_resolved' end,
  4503, 20, 4503, 900, 3603, created_at - interval '2 hours'
from dispute_fixture;

insert into public.disputes (id, booking_id, status, created_at, reason_category, description)
select id, booking_id, status, created_at,
  case when position <> 21 then 'service_issue' end,
  case when position = 1 then 'Synthetic QA report for the selected case.'
    when position <> 21 then 'Synthetic hidden report for another case.' end
from dispute_fixture;

-- A second dispute on the selected booking may contribute its safe category to
-- the booking section. Its report belongs exclusively to its own detail.
insert into public.disputes (booking_id, status, created_at, reason_category, description)
select booking_id, 'resolved_operational', created_at - interval '1 day',
  'other', 'Synthetic hidden sibling dispute report.'
from dispute_fixture where position = 1;

insert into public.barber_earnings (
  booking_id, barber_id, status, gross_cents, commission_cents, barber_net_cents, available_at
)
select booking_id, :'barber'::uuid,
  case when position = 22 then 'available'::public.earning_status else 'pending' end,
  4503, 900, 3603, case when position = 22 then now() end
from dispute_fixture where position <> 21;

with address as (
  insert into public.client_addresses (client_id, location)
  values (:'client'::uuid, extensions.st_makepoint(151, -33)::extensions.geography)
  returning id, location
)
insert into private.booking_request_snapshots (
  request_id, service_price_cents, commission_pct_snapshot, gross_cents, commission_cents, barber_net_cents,
  cancellation_refund_pct, cancellation_inconvenience_pct, late_cancel_window_hours, client_address_id,
  address_snapshot, address_location, client_snapshot, barber_snapshot, service_snapshot, notes, created_at
)
select f.request_id, 4503, 20, 4503, 900, 3603, 75, 25, 12, a.id,
  '{"line1":"Synthetic hidden street","accessNotes":"synthetic hidden access"}', a.location,
  '{"displayName":"Synthetic Dispute Customer","mobile":"+61400000000"}', '{}',
  '{"displayName":"Synthetic Fade","private":"synthetic hidden service metadata"}',
  'synthetic hidden booking note', f.created_at - interval '1 day'
from dispute_fixture f cross join address a where f.position = 1;

with payment as (
  insert into public.payments (
    booking_request_id, booking_id, status, gross_cents, refunded_cents, commission_cents,
    barber_net_cents, stripe_payment_intent_id, stripe_charge_id, stripe_balance_transaction_id, processing_fee_cents
  )
  select request_id, booking_id, 'captured', 4503, 0, 900, 3603,
    'pi_QADispute' || replace(id::text, '-', ''),
    'ch_QADispute' || replace(id::text, '-', ''),
    'txn_QADispute' || replace(id::text, '-', ''), 100
  from dispute_fixture where position = 1 returning id, booking_id
)
insert into private.payment_capture_events (payment_id, booking_id, outcome)
select id, booking_id, 'captured' from payment;

insert into public.booking_status_history (
  booking_id, from_status, to_status, actor_role, actor_id, reason, created_at
)
select booking_id, 'completed_by_barber', 'disputed', 'client', :'client'::uuid,
  'Synthetic status history ' || event, created_at + interval '1 second'
from dispute_fixture cross join generate_series(1, 22) event where position = 1;

insert into private.dispute_admin_notice_events (dispute_id, created_at)
select id, created_at from dispute_fixture where position = 1;

select jsonb_build_object(
  'active', (
    select jsonb_agg(id order by created_at, id) from dispute_fixture where position <= 22
  ),
  'closed', (
    select jsonb_agg(id order by created_at desc, id desc) from dispute_fixture where position > 22
  ),
  'focus', (select id from dispute_fixture where position = 1),
  'focusBooking', (select booking_id from dispute_fixture where position = 1),
  'missingEarning', (select id from dispute_fixture where position = 21),
  'availableEarning', (select id from dispute_fixture where position = 22)
);
commit;
