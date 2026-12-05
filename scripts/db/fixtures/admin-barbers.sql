begin;
insert into public.client_profiles (id) values (:'client'::uuid) on conflict do nothing;

insert into public.client_addresses (
  client_id, directory_id, location, label, line1, unit, suburb, state, postcode, access_notes
)
values (:'client'::uuid, :'marker', extensions.st_makepoint(150.5, -33.5)::extensions.geography,
  'Synthetic address', 'Example Street', '', 'Example Suburb', 'NSW', '2000', '');

insert into public.public_areas (id, code, label, vintage, source_url, attribution, archive_sha256, boundary)
values (:'marker', :'marker', 'Example Suburb', 2021, 'https://example.invalid', 'Synthetic QA',
  repeat('0', 64), extensions.st_geomfromtext('MULTIPOLYGON(((150 -34,151 -34,151 -33,150 -33,150 -34)))', 4326));

insert into public.barber_profiles (id, display_name, bio, years_experience, service_area, service_radius_km, public_area_id)
values (:'barber'::uuid, :'marker' || ' %_ Barber', 'Synthetic mobile barber', 6,
  extensions.st_makepoint(150.5, -33.5)::extensions.geography, 12, :'marker');
update public.profiles set verification_status = 'verified', onboarding_completed_at = now()
where id = :'barber'::uuid;

insert into private.stripe_connect_accounts (
  barber_id, platform_account_id, stripe_account_id, account_status, charges_enabled, payouts_enabled,
  requirements_summary, requirements_checked_at
)
values (:'barber'::uuid, 'acct_LocalAdminFixture', 'acct_Local' || replace(:'barber', '-', ''), 'verified', true, true,
  '{"actionDue":[],"underReview":["identity"]}', now());

create temporary table directory_fixtures (id uuid default gen_random_uuid(), position integer) on commit drop;
insert into directory_fixtures (position) select item from generate_series(1, 21) item;
insert into auth.users (id, email) select id, id || '@example.invalid' from directory_fixtures;
insert into public.profiles (id, role, verification_status)
select id, 'barber', 'verified' from directory_fixtures;
insert into public.barber_profiles (id, display_name)
select id, :'marker' || ' Directory ' || position from directory_fixtures;
-- Deliberately overdue materialization with no live offences.
insert into public.barber_reliability_state (id, level, automatic_level, offence_count, evaluated_at, next_recovery_at)
select id, 'restricted', 'restricted', 3, now() - interval '31 days', now() - interval '1 day'
from directory_fixtures where position = 1;

insert into public.barber_services (barber_id, service_category_id, price_cents, archived_at)
select :'barber'::uuid, id, 4500, case when slug = 'skin_fade' then now() end
from public.service_categories where slug in ('haircut', 'skin_fade');

insert into public.available_now_sessions (
  barber_id, location, status, location_source, radius_km, available_until, public_area_id
)
values (:'barber'::uuid, extensions.st_makepoint(150.5, -33.5)::extensions.geography, 'active',
  'gps', 12, now() + interval '4 hours', :'marker');

create temporary table booking_fixtures (
  position integer,
  request_id uuid default gen_random_uuid(),
  booking_id uuid default gen_random_uuid()
) on commit drop;
insert into booking_fixtures (position) select item from generate_series(1, 4) item;
insert into public.booking_requests (id, client_id, barber_id, booking_type, status)
select request_id, :'client'::uuid, :'barber'::uuid, 'scheduled', 'accepted' from booking_fixtures;
insert into public.bookings (
  id, request_id, client_id, barber_id, booking_type, status, service_price_cents,
  commission_pct_snapshot, gross_cents, commission_cents, barber_net_cents
)
select booking_id, request_id, :'client'::uuid, :'barber'::uuid,
  'scheduled', 'cancelled', 4500, 20, 4500, 900, 3600 from booking_fixtures;
insert into public.barber_earnings (booking_id, barber_id, status, gross_cents, commission_cents, barber_net_cents)
select booking_id, :'barber'::uuid, 'paid_out', 4500, 900, 3600 from booking_fixtures where position = 1;
with batch as (
  insert into public.payout_batches(status) values ('paid') returning id
)
insert into public.payout_batch_items (batch_id, barber_id, status, barber_net_cents)
select id, :'barber'::uuid, 'paid', 3600 from batch;

insert into public.barber_reliability_events (barber_id, created_at)
select :'barber'::uuid, now() - interval '40 days' from generate_series(1, 19);
-- Replay one qualifying cancellation at a time so each event sees the previous level.
do $$
declare offence record;
begin
  for offence in
    select b.barber_id, b.id from booking_fixtures f join public.bookings b on b.id = f.booking_id
    order by f.position
  loop
    insert into public.barber_reliability_events (barber_id, booking_id, cancellation_offence)
    values (offence.barber_id, offence.id, true);
  end loop;
end
$$;

select jsonb_build_object(
  'address', (select id from public.client_addresses where directory_id = :'marker' and client_id = :'client'::uuid),
  'other', (select id from directory_fixtures where position = 1),
  'history', (select jsonb_agg(id order by created_at, id) from public.barber_reliability_events
    where barber_id = :'barber'::uuid));
commit;
