import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { sqlValue as q } from './core-fixtures.mjs';
import { withIsolatedSchema } from './isolated-schema.mjs';

const dictionary = readFileSync(
  new URL('../../docs/architecture/product-analytics.md', import.meta.url),
  'utf8',
);
const documentedEvents = [...dictionary.matchAll(/^\| `([a-z_]+)` \|/gm)]
  .map((match) => match[1])
  .sort();
const eventCounts = { request_submitted: 3, search_performed: 2 };

await withIsolatedSchema(async ({ query, replay, files }) => {
  // The platform's pre-data dump omits Auth PK constraints.
  query('alter table auth.sessions add primary key (id);');
  replay(files);
  const verify = (sql) => {
    const proof = query(`\\set VERBOSITY default\n${sql}`, {
      mustSucceed: false,
    });
    assert.equal(proof.status, 0, proof.stderr);
    return proof.stdout.trim();
  };

  verify(`create schema vault;
    create extension supabase_vault with schema vault;
    create extension pg_net with schema extensions;`);

  const client = randomUUID();
  const other = randomUUID();
  const barber = randomUUID();
  const category = randomUUID();
  const address = randomUUID();
  const service = randomUUID();
  const requests = [randomUUID(), randomUUID(), randomUUID()];
  const payments = requests.map(() => randomUUID());
  const booking = randomUUID();
  const disputedBooking = randomUUID();
  const config = {
    environment: 'development',
    host: 'https://us.i.posthog.com',
    projectKey: 'phc_SyntheticProofOnly',
    syntheticAccountIds: [client],
  };
  const point = 'SRID=4326;POINT(151.2 -33.8)';
  const fixtureText = '22 Fictional Analytics Lane';
  const nearbySearch = q(
    JSON.stringify({
      bookingType: 'scheduled',
      serviceCategoryId: category,
      radiusKm: 10,
      lat: -33.8,
      lng: 151.2,
    }),
  );
  const requestValues = requests.map(
    (id) => `(${q(id)},${q(client)},${q(barber)},'scheduled','pending',
      now()+interval '1 hour',now()+interval '2 hours',${q(category)},${q(service)})`,
  );
  const paymentValues = payments.map(
    (id, i) => `(${q(id)},${q(requests[i])},'authorised',4503,900,3603,0,
      ${q('pi_SyntheticAnalytics' + i)},now()+interval '1 day',clock_timestamp())`,
  );

  const proof = verify(`
    begin;
    set local role postgres;
    set local request.jwt.claims = '{"role":"service_role"}';

    -- Disabled capture and non-synthetic users must produce no queued request.
    insert into auth.users (id) values (${q(client)}),(${q(other)}),(${q(barber)});
    insert into public.profiles (id,role,verification_status)
      values (${q(barber)},'barber','verified');
    select vault.create_secret(${q(JSON.stringify({ ...config, environment: 'production' }))},
      'quicktrimr_product_analytics_development');
    select private.capture_product_analytics('search_performed',${q(client)});
    select vault.update_secret(id, ${q(JSON.stringify(config))}) from vault.secrets
      where name = 'quicktrimr_product_analytics_development';
    insert into public.profiles (id,role,verification_status)
      values (${q(client)},'client','not_started'),(${q(other)},'client','not_started');
    insert into public.client_profiles(id) values (${q(client)}),(${q(other)});
    update public.profiles set onboarding_completed_at = now() where id=${q(client)};
    update public.profiles set onboarding_completed_at = null where id=${q(client)};
    update public.profiles set onboarding_completed_at = now() where id=${q(client)};

    insert into public.public_areas(id,code,label,vintage,source_url,attribution,archive_sha256,boundary)
    values ('analytics-fixture','analytics-fixture','Synthetic Analytics Area',2021,
      'https://example.invalid','Test only',repeat('0',64),
      'SRID=4326;MULTIPOLYGON(((151 -34,152 -34,152 -33,151 -33,151 -34)))');
    insert into public.barber_profiles(id,display_name,bio,years_experience,public_area_id,service_area,service_radius_km)
      values (${q(barber)},'Synthetic Name','Synthetic bio',5,'analytics-fixture',${q(point)},12);
    insert into private.stripe_connect_accounts(barber_id, platform_account_id, stripe_account_id,
      account_status, charges_enabled, payouts_enabled) values
      (${q(barber)},'acct_SyntheticAnalyticsPlatform','acct_SyntheticAnalyticsBarber','verified',true,true);
    insert into public.service_categories(id,slug,display_name,description,display_order,min_price_cents,max_price_cents)
      values (${q(category)},'analytics-fixture','Synthetic Service Name','Test only',1,2000,15000);
    insert into public.barber_services(id,barber_id,service_category_id,price_cents)
      values (${q(service)},${q(barber)},${q(category)},4503);
    insert into public.client_addresses(id,client_id,location,directory_id,label,line1,suburb,state,postcode,unit,access_notes)
      values (${q(address)},${q(client)},${q(point)},'synthetic-analytics','Synthetic label',
        ${q(fixtureText)},'Synthetic Suburb','NSW','2000','','Synthetic entry');

    select public.browse_discover_barbers(${q(client)},${q(address)},${q(category)},${q(fixtureText)},'scheduled');
    select public.search_nearby_barbers(${q(client)},${nearbySearch});
    select public.search_nearby_barbers(${q(client)},${nearbySearch},
      jsonb_build_object('demoted',false,'distanceMeters',0,'priceCents',4503,'rating',null,'ratingCount',0,'barberId',${q(barber)}::uuid));
    select public.get_public_barber_profile(${q(client)},${q(barber)},null,${q(category)});

    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,expires_at,service_category_id,barber_service_id)
      values ${requestValues.join(',')};
    insert into public.payments(id,booking_request_id,status,gross_cents,commission_cents,barber_net_cents,refunded_cents,
      stripe_payment_intent_id,authorisation_expires_at,request_authorised_at) values ${paymentValues.join(',')};
    update public.booking_requests set status='accepted' where id=${q(requests[0])};
    update public.booking_requests set status='declined' where id=${q(requests[1])};
    update public.booking_requests set status='expired' where id=${q(requests[2])};

    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
      commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents) values
      (${q(booking)},${q(requests[0])},${q(client)},${q(barber)},'scheduled','accepted_pending_payment',4503,20,4503,900,3603),
      (${q(disputedBooking)},${q(requests[1])},${q(client)},${q(barber)},'scheduled','disputed',4503,20,4503,900,3603);
    select public.capture_authorised_payment(${q(payments[0])},'begin');
    select public.capture_authorised_payment(${q(payments[0])},'complete','pi_SyntheticAnalytics0',4503,'ch_SyntheticAnalytics0','txn_SyntheticAnalytics0',100);
    select public.capture_authorised_payment(${q(payments[0])},'complete','pi_SyntheticAnalytics0',4503,'ch_SyntheticAnalytics0','txn_SyntheticAnalytics0',100);
    insert into private.payment_capture_events(payment_id,booking_id,outcome) values
      (${q(payments[1])},${q(disputedBooking)},'capture_failed');
    select set_config('request.jwt.claims', ${q(JSON.stringify({ role: 'authenticated', sub: barber }))}, true);
    select public.mark_booking_on_the_way(${q(booking)});
    select public.mark_booking_arrived(${q(booking)});
    select public.mark_booking_complete_by_barber(${q(booking)});
    select set_config('request.jwt.claims', ${q(JSON.stringify({ role: 'authenticated', sub: client }))}, true);
    select public.confirm_booking_complete_by_client(${q(booking)});
    select public.confirm_booking_complete_by_client(${q(booking)});
    insert into public.booking_status_history(booking_id,to_status,reason,actor_id,actor_role) values
      (${q(disputedBooking)},'disputed',${q(fixtureText)},${q(client)},'client');
    set local request.jwt.claims = '{"role":"service_role"}';
    select public.commit_booking_review(${q(client)},b.id,4.5,${q(fixtureText)},
      private.booking_review_facts(b),private.review_deadline_days(),
      private.review_instant(clock_timestamp()+interval '1 day'))
    from public.bookings b where b.id=${q(booking)};

    select json_build_object('events', (
      select jsonb_agg(convert_from(body,'UTF8')::jsonb order by id)
      from net.http_request_queue where url='https://us.i.posthog.com/i/v0/e/'
    ), 'rls', (
      select relrowsecurity from pg_class where oid='private.product_analytics_milestones'::regclass
    ), 'bypassable', (
      select bool_or(has_table_privilege(role,'private.product_analytics_milestones','SELECT,INSERT,UPDATE,DELETE'))
      from (values ('anon'),('authenticated'),('service_role')) roles(role)
    ));
    rollback;
  `);
  const result = JSON.parse(
    proof.split('\n').find((line) => line.startsWith('{"events"')),
  );
  assert.equal(result.rls, true);
  assert.equal(result.bypassable, false);
  const seen = [...new Set(result.events.map(({ event }) => event))].sort();
  assert.deepEqual(seen, documentedEvents);
  for (const name of documentedEvents) {
    assert.equal(
      result.events.filter(({ event }) => event === name).length,
      eventCounts[name] ?? 1,
      name,
    );
  }
  assert.ok(
    result.events.findIndex(({ event }) => event === 'request_accepted') <
      result.events.findIndex(({ event }) => event === 'payment_captured'),
  );
  for (const event of result.events) {
    assert.deepEqual(Object.keys(event).sort(), [
      'api_key',
      'distinct_id',
      'event',
      'properties',
      'timestamp',
    ]);
    assert.equal(event.distinct_id, client);
    assert.equal(event.api_key, config.projectKey);
    assert.equal(event.properties.$process_person_profile, false);
    assert.equal(event.properties.$geoip_disable, true);
    const { booking_type, service_category, outcome, ...controls } =
      event.properties;
    assert.deepEqual(Object.keys(controls).sort(), [
      '$geoip_disable',
      '$process_person_profile',
    ]);
    if (booking_type !== undefined) assert.equal(booking_type, 'scheduled');
    if (service_category !== undefined)
      assert.equal(service_category, category);
    if (outcome !== undefined)
      assert.match(
        outcome,
        /^(submitted|accepted|declined|expired|captured|on_the_way|completed|disputed)$/,
      );
    assert.doesNotMatch(
      JSON.stringify(event),
      /Fictional|Synthetic Service|:4503\b|151\.2|-33\.8|acct_Synthetic|pi_Synthetic/,
    );
  }
  console.log(
    '13 documented events matched their queued PostHog payloads. Default-off, synthetic-account gating, opaque attribution, milestone deduplication and private-table RLS passed.',
  );

  const stageConfig = {
    ...config,
    environment: 'staging',
    projectKey: 'phc_StagingProofOnly',
  };
  const stageProof = verify(`
    begin;
    select vault.create_secret(${q(JSON.stringify({ ...stageConfig, environment: 'production' }))},
      'quicktrimr_product_analytics_staging');
    select private.capture_product_analytics('search_performed',${q(client)});
    select vault.update_secret(id, ${q(JSON.stringify(stageConfig))}) from vault.secrets
      where name = 'quicktrimr_product_analytics_staging';
    select private.capture_product_analytics('search_performed',${q(other)});
    select vault.create_secret(${q(JSON.stringify(config))}, 'quicktrimr_product_analytics_development');
    select private.capture_product_analytics('search_performed',${q(client)});
    delete from vault.secrets where name = 'quicktrimr_product_analytics_development';
    select private.capture_product_analytics('search_performed',${q(client)});
    select jsonb_build_object('stageEvents', jsonb_agg(convert_from(body,'UTF8')::jsonb))
      from net.http_request_queue where url='https://us.i.posthog.com/i/v0/e/';
    rollback;
  `);
  const { stageEvents } = JSON.parse(
    stageProof.split('\n').find((line) => line.startsWith('{"stageEvents":')),
  );
  assert.equal(stageEvents.length, 1);
  const [stageEvent] = stageEvents;
  assert.equal(stageEvent.api_key, stageConfig.projectKey);
  assert.equal(stageEvent.distinct_id, client);
  assert.deepEqual(stageEvent.properties, {
    $process_person_profile: false,
    $geoip_disable: true,
  });
  console.log(
    'Staging queued one scrubbed event for its synthetic account. Conflicting, mismatched and non-allowlisted configurations queued nothing.',
  );
});
