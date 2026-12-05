begin;
insert into public.client_profiles (id) values (:'client'::uuid) on conflict do nothing;
insert into public.barber_profiles (id, service_area)
values (:'barber'::uuid, extensions.st_makepoint(151, -33)::extensions.geography) on conflict do nothing;
insert into public.client_addresses (client_id, location)
values (:'client'::uuid, extensions.st_makepoint(151, -33)::extensions.geography);

create temporary table admin_bookings_fixture (
  name text,
  booking_id uuid default gen_random_uuid(),
  request_id uuid default gen_random_uuid(),
  payment_id uuid default gen_random_uuid(),
  session_id uuid default gen_random_uuid(),
  created_at timestamptz,
  booking_type public.booking_type default 'scheduled',
  status public.booking_status default 'paid_confirmed'
) on commit drop;

-- Sydney's daylight-saving start is a 23-hour calendar day. Each list row
-- has a Sydney creation date independent of its Scheduled appointment.
insert into admin_bookings_fixture (name, created_at, booking_type, status) values
  ('auto', '2026-10-03T14:00:00Z', 'scheduled', 'completed_by_barber'),
  ('pending', '2026-10-04T12:59:59.999999Z', 'available_now', 'accepted_pending_payment'),
  ('cancelled', '2026-10-05T12:00:00Z', 'scheduled', 'cancelled'),
  ('before', '2026-10-03T13:59:59.999999Z', 'scheduled', 'paid_confirmed'),
  ('after', '2026-10-04T13:00:00Z', 'scheduled', 'paid_confirmed');
insert into admin_bookings_fixture (name, created_at)
select 'tied-' || item, '2026-10-04T00:00:00Z' from generate_series(1, 20) item;

insert into public.available_now_sessions (id, barber_id, location, status)
select session_id, :'barber'::uuid, extensions.st_makepoint(151, -33)::extensions.geography, 'expired'
from admin_bookings_fixture where booking_type = 'available_now';

insert into public.booking_requests (
  id, client_id, barber_id, booking_type, status, scheduled_for, expires_at, available_now_session_id, created_at
)
select request_id, :'client'::uuid, :'barber'::uuid, booking_type, 'accepted',
  case when booking_type = 'scheduled' then created_at + interval '3 days' end,
  created_at + case when booking_type = 'available_now' then interval '5 minutes' else interval '2 hours' end,
  case when booking_type = 'available_now' then session_id end, created_at - interval '1 minute'
from admin_bookings_fixture;

insert into public.bookings (
  id, request_id, client_id, barber_id, booking_type, status,
  service_price_cents, commission_pct_snapshot, gross_cents, commission_cents, barber_net_cents,
  client_respond_by, created_at, updated_at
)
select booking_id, request_id, :'client'::uuid, :'barber'::uuid, booking_type, status,
  4503, 20, 4503, 900, 3603,
  case when name = 'auto' then now() - interval '2 minutes' end, created_at, created_at
from admin_bookings_fixture;

insert into private.booking_request_snapshots (
  request_id, service_price_cents, commission_pct_snapshot, gross_cents, commission_cents, barber_net_cents,
  cancellation_refund_pct, cancellation_inconvenience_pct, late_cancel_window_hours,
  client_address_id, address_snapshot, address_location, client_snapshot, barber_snapshot, service_snapshot,
  notes, created_at
)
select f.request_id, 4503, 20, 4503, 900, 3603,
  case when f.booking_type = 'scheduled' then 75 else 50 end,
  case when f.booking_type = 'scheduled' then 25 else 50 end, 12,
  a.id, '{"line1":"Synthetic private street","accessNotes":"hidden-entry"}', a.location,
  '{"displayName":"Synthetic private customer","mobile":"synthetic-private-mobile"}',
  '{"displayName":"Synthetic private barber"}',
  '{"displayName":"Synthetic Haircut","other":"hidden-service-payload"}',
  'hidden-booking-notes', f.created_at
from admin_bookings_fixture f cross join lateral (
  select a.id, a.location from public.client_addresses a where a.client_id = :'client'::uuid
  order by a.created_at desc, a.id desc limit 1
) a
where f.name in ('auto', 'pending', 'cancelled');

insert into public.payments (
  id, booking_request_id, booking_id, status, gross_cents, refunded_cents, commission_cents,
  barber_net_cents, stripe_payment_intent_id, stripe_charge_id, stripe_balance_transaction_id,
  processing_fee_cents, capture_failure_reason, recovery_deadline, created_at
)
select payment_id, request_id, booking_id,
  (case when name = 'auto' then 'captured' when name = 'cancelled' then 'partially_refunded'
    else 'capture_failed' end)::public.payment_status,
  4503, case when name = 'cancelled' then 3378 else 0 end, 900, 3603,
  'pi_QA' || replace(payment_id::text,'-',''),
  case when name <> 'pending' then 'ch_QA' || replace(payment_id::text,'-','') end,
  case when name <> 'pending' then 'txn_QA' || replace(payment_id::text,'-','') end,
  case when name <> 'pending' then 100 end,
  case when name = 'pending' then 'capture_failed' end,
  case when name = 'pending' then created_at + interval '5 minutes' end,
  created_at
from admin_bookings_fixture where name in ('auto', 'pending', 'cancelled');

insert into public.payments (id, booking_id, status, gross_cents, refunded_cents, stripe_payment_intent_id)
select payment_id, booking_id, 'disputed', 4503, 0, 'unknown-synthetic-provider-field-' || payment_id
from admin_bookings_fixture where name = 'before';

insert into private.payment_capture_events (payment_id, booking_id, outcome, created_at)
select payment_id, booking_id, 'captured', created_at from admin_bookings_fixture where name = 'auto';
insert into private.retired_request_payment_intents (payment_id, stripe_intent_id, released_at)
select payment_id, 'pi_RetiredQA' || replace(payment_id::text,'-',''), created_at
from admin_bookings_fixture where name = 'pending';

insert into public.barber_earnings (
  booking_id, barber_id, status, gross_cents, commission_cents, barber_net_cents
)
select booking_id, :'barber'::uuid, 'pending', 4503, 900, 3603
from admin_bookings_fixture where name = 'auto' on conflict (booking_id) do nothing;

-- History has tied linked records so paging must use the reference tie-break.
insert into public.booking_status_history (
  booking_id, from_status, to_status, actor_id, actor_role, reason, created_at
)
select f.booking_id, 'paid_confirmed', 'on_the_way', :'barber'::uuid, 'barber',
  'Synthetic history fixture ' || item, f.created_at + interval '1 second'
from admin_bookings_fixture f cross join generate_series(1, 20) item where f.name = 'auto';
insert into public.booking_status_history (
  booking_id, from_status, to_status, actor_id, actor_role, reason, created_at
)
select booking_id, 'arrived', 'completed_by_barber', :'barber'::uuid, 'barber',
  'RULE-COMPLETE-01', now() - interval '1 hour'
from admin_bookings_fixture where name = 'auto';
do $$
declare target record;
begin
  select b.id, b.client_respond_by into strict target
  from public.bookings b join admin_bookings_fixture f on f.booking_id = b.id where f.name = 'auto';
  if not private.complete_due_booking(target.id, 'completed_by_barber', target.client_respond_by) then
    raise exception 'Expected the due workflow to complete the synthetic booking';
  end if;
end
$$;

insert into public.disputes (booking_id, status, reason_category, description)
select booking_id, 'resolved_operational', 'service_not_delivered', 'hidden-written-dispute-description'
from admin_bookings_fixture where name = 'cancelled';

insert into private.stripe_refund_mappings (
  operation_id, payment_id, stripe_refund_id, amount_cents, provider_status, is_cancellation
)
select booking_id, payment_id, 're_QA' || replace(payment_id::text,'-',''), 3378, 'succeeded', true
from admin_bookings_fixture where name = 'cancelled';

insert into private.booking_cancellations (
  booking_id, payment_id, actor_id, confirmed_at, rule_applied, refund_cents, inconvenience_cents, status, due_at
)
select booking_id, payment_id, :'client'::uuid, created_at + interval '71 hours', 'RULE-CANCEL-03', 3378, 1125, 'succeeded', null
from admin_bookings_fixture where name = 'cancelled';

select jsonb_build_object(
  'records', (select jsonb_object_agg(name, jsonb_build_object(
    'booking', booking_id, 'request', request_id, 'payment', payment_id
  )) from admin_bookings_fixture),
  'history', (select jsonb_agg(h.id order by h.created_at, h.id)
    from public.booking_status_history h join admin_bookings_fixture f on f.booking_id = h.booking_id
    where f.name = 'auto')
);
commit;
