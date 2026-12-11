import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { createDiscoveryHandler } from '../../supabase/functions/_shared/discovery/handler.ts';
import { apiJson, makeUsers } from '../db/api-test-helpers.mjs';
import { bookingSnapshotExample, sqlValue as q } from '../db/core-fixtures.mjs';

import { localReliabilityStatus, parallelQuery, query } from './local.mjs';

const stack = localReliabilityStatus();
const { users, tokens } = await makeUsers(stack, {
  additional: ['admin', 'unprofiled'],
  adversarialMetadata: true,
});
const admin = q(users.admin);
const client = q(users.clientA);
const barber = q(users.barberA);
const other = q(users.barberB);
const address = q(randomUUID());
const session = q(randomUUID());
const point = "'SRID=4326;POINT(145.2 -38.2)'::extensions.geography";
const amounts = Object.values(bookingSnapshotExample).join(',');
const post = (path, token, input) =>
  apiJson(stack, path, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });
const adminRoute = '/functions/v1/admin-update-reliability-state';
const alias = '/functions/v1/admin-update-barber-status';
const adminChange = (toLevel, extra = {}, route = adminRoute) =>
  post(route, tokens.admin, {
    barberId: users.barberA,
    toLevel,
    reason: 'Synthetic review.',
    ...extra,
  });
const barberState = async (token = tokens.barberA) => {
  const result = await apiJson(
    stack,
    '/functions/v1/start-available-now-session',
    token,
  );
  assert.equal(result.status, 200, 'Barber owner standing endpoint');
  return result.body.reliability;
};
const snapshot = () =>
  JSON.parse(
    query(
      `select row_to_json(r) from public.barber_reliability_state r where id=${barber}`,
    ),
  );
const offenceCount = () =>
  Number(
    query(
      `select count(*) from public.barber_reliability_events where barber_id=${barber} and cancellation_offence`,
    ),
  );
const service = stack.SERVICE_ROLE_KEY;
const rpc = (name, token, input) => post('/rest/v1/rpc/' + name, token, input);
const pass = (description) => console.log('PASS ' + description);

query(`
  insert into public.profiles(id,role,verification_status) values
    (${admin}, 'admin', 'verified'), (${client}, 'client', 'not_started'),
    (${barber}, 'barber', 'verified'), (${other}, 'barber', 'verified');
  insert into public.client_profiles(id) values (${client});
  insert into public.barber_profiles(id, service_area) values (${barber},${point}), (${other},${point});
  insert into public.available_now_sessions(id,barber_id,location,status,location_source,radius_km,available_until)
    values (${session},${barber},${point},'active','gps',10,clock_timestamp()+interval '1 hour');
  insert into public.client_addresses(id,client_id,location) values (${address},${client},${point});
`);

for (const [token, expected] of [
  [null, 401],
  ['invalid', 401],
  [tokens.clientA, 403],
  [tokens.barberA, 403],
  [tokens.unprofiled, 403],
]) {
  for (const route of [adminRoute, alias]) {
    const response = await post(route, token, {
      barberId: users.barberA,
      toLevel: 'suspended',
      reason: 'Test.',
    });
    assert.equal(response.status, expected, route);
  }
}
const malformed = await adminChange('watch', { reason: '' });
assert.equal(malformed.status, 422);
assert.ok(malformed.body.fields.reason);
const notEligible = await adminChange('suspended');
assert.equal(notEligible.status, 409);
assert.equal(notEligible.body.error, 'suspension_not_eligible');
assert.equal((await barberState()).level, 'good_standing');
pass(
  'Both admin routes reject unauthenticated clients, barbers and unprofiled users; reason and suspension threshold enforced.',
);

function createPaidBooking({ type = 'scheduled', hours = 1 } = {}) {
  const booking = randomUUID();
  const b = q(booking);
  const r = q(randomUUID());
  const p = q(randomUUID());
  query(`
    begin;
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,available_now_session_id)
      values (${r},${client},${barber},${q(type)},'accepted',
        ${type === 'scheduled' ? `clock_timestamp()+${hours}*interval '1 hour'` : 'null'},
        ${type === 'available_now' ? session : 'null'});
    insert into private.booking_request_snapshots(
      request_id,service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents,
      cancellation_refund_pct,cancellation_inconvenience_pct,late_cancel_window_hours,
      client_address_id,address_snapshot,address_location,client_snapshot,barber_snapshot,service_snapshot,created_at
    ) values (${r},${amounts},75,25,12,${address},'{}',${point},'{}','{}','{}',clock_timestamp());
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,
      service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
    values (${b},${r},${client},${barber},${q(type)},'paid_confirmed',${amounts});
    insert into public.payments(id,booking_id,booking_request_id,status,gross_cents,refunded_cents,
      commission_cents,barber_net_cents,stripe_charge_id,stripe_balance_transaction_id,processing_fee_cents)
    values (${p},${b},${r},'captured',4500,0,900,3600,'ch_fixture_'||${p},'txn_fixture_'||${p},107);
    insert into private.payment_capture_events(payment_id,booking_id,outcome)
      values (${p},${b},'captured');
    commit;
  `);
  return booking;
}
const cancel = (
  booking,
  {
    actor = users.barberA,
    rule = 'RULE-CANCEL-04',
    refund = 4500,
    fee = 0,
  } = {},
) =>
  rpc('record_booking_cancellation', service, {
    p_booking_id: booking,
    p_actor_id: actor,
    p_evaluated_at: new Date().toISOString(),
    p_rule: rule,
    p_refund_cents: refund,
    p_inconvenience_cents: fee,
  });

assert.equal(
  (await cancel(createPaidBooking({ hours: 48 }), { rule: 'RULE-CANCEL-02' }))
    .status,
  200,
);
assert.equal(
  (
    await cancel(createPaidBooking(), {
      actor: users.clientA,
      rule: 'RULE-CANCEL-03',
      refund: 3375,
      fee: 1125,
    })
  ).status,
  200,
);
assert.equal(offenceCount(), 0);

const offences = [];
for (const level of ['watch', 'limited', 'restricted', 'restricted']) {
  const before = offences.length;
  const booking = createPaidBooking({
    type: before === 1 ? 'available_now' : 'scheduled',
  });
  const results = await Promise.all(
    Array.from({ length: 5 }, () => cancel(booking)),
  );
  assert.deepEqual(
    results.map((r) => r.status).sort(),
    [200, 409, 409, 409, 409],
  );
  assert.equal(offenceCount(), before + 1);
  offences.push(
    query(
      `select id from public.barber_reliability_events where booking_id=${q(booking)} and cancellation_offence`,
    ),
  );
  const state = snapshot();
  assert.equal(state.level, level);
  assert.equal(state.offence_count, before + 1);
  const evidence = JSON.parse(
    query(
      `select row_to_json(e) from public.barber_reliability_events e where id=${q(offences.at(-1))}`,
    ),
  );
  assert.equal(evidence.resulting_level, level);
  assert.equal(evidence.policy.thresholds.limited, 2);
  if (before > 0)
    assert.equal(state.cooldown_until, evidence.possible_cooldown_until);
  assert.equal((await barberState()).level, level);
}
assert.equal((await barberState()).availableNowAllowed, false);
assert.equal((await barberState(tokens.barberB)).level, 'good_standing');
pass(
  'Five concurrent calls across four cancellations yield one offence each. Early Scheduled and client cancellations add no offence.',
);

const previous = snapshot();
const fourth = offences.at(-1);
const staleReview = await adminChange('good_standing', {
  correctedEventId: fourth,
});
assert.equal(staleReview.status, 409);
assert.equal(staleReview.body.error, 'reliability_changed');
assert.equal(
  (await adminChange('restricted', { correctedEventId: fourth })).status,
  200,
);
assert.equal(offenceCount(), 4);
assert.equal(snapshot().offence_count, 3);
assert.ok(
  Date.parse(snapshot().cooldown_until) < Date.parse(previous.cooldown_until),
);
assert.equal(
  (await adminChange('restricted', { correctedEventId: fourth })).status,
  422,
);
assert.equal(
  (await adminChange('watch', { correctedEventId: randomUUID() })).status,
  422,
);
assert.equal((await adminChange('good_standing', {}, alias)).status, 200);
assert.equal((await barberState()).level, 'good_standing');
assert.equal((await barberState()).availableNowAllowed, false);
const replacement = createPaidBooking();
assert.equal((await cancel(replacement)).status, 200);
assert.equal((await barberState()).level, 'restricted');

const unaffected = createPaidBooking();
const financial = () =>
  query(`select b.status||':'||e.status||':'||e.barber_net_cents
  from public.bookings b join public.barber_earnings e on e.booking_id=b.id where b.id=${q(unaffected)}`);
assert.equal(financial(), 'paid_confirmed:pending:3600');
const suspended = await adminChange('suspended', {}, alias);
assert.equal(suspended.status, 200);
assert.equal((await barberState()).requiresHumanReinstatement, true);
assert.equal((await barberState()).recoveryEligibleAt, null);
assert.equal(financial(), 'paid_confirmed:pending:3600');
const underSuspension = query(
  `select row_to_json(r) from private.reliability_at(${barber},clock_timestamp()+interval '31 days') r`,
);
assert.equal(JSON.parse(underSuspension).level, 'suspended');
assert.equal(JSON.parse(underSuspension).automatic_level, 'good_standing');
assert.equal((await adminChange('restricted')).status, 200);
assert.equal((await barberState()).requiresHumanReinstatement, false);
pass(
  'Reasoned correction, direct override, audited suspension, human reinstatement and unchanged existing booking/earnings.',
);

const adminInputs = {
  p_admin: users.admin,
  p_barber: users.barberA,
  p_to_level: 'watch',
  p_reason: 'Attempted unauthorized update.',
  p_correction: null,
};
for (const token of [tokens.clientA, tokens.barberA, tokens.admin]) {
  assert.equal(
    (await rpc('apply_barber_reliability_admin', token, adminInputs)).status,
    403,
  );
}
assert.equal(
  (
    await rpc('apply_barber_reliability_admin', service, {
      ...adminInputs,
      p_admin: users.clientA,
    })
  ).status,
  403,
);
for (const [method, body] of [
  ['GET', undefined],
  ['PATCH', { booking_id: null }],
  ['DELETE', undefined],
  ['POST', { barber_id: users.barberA }],
]) {
  const result = await apiJson(
    stack,
    '/rest/v1/barber_reliability_events?id=eq.' + fourth,
    tokens.barberB,
    { method, ...(body ? { body: JSON.stringify(body) } : {}) },
  );
  assert.equal(result.status, 403);
  assert.equal(result.body.code, '42501');
}
for (const statement of [
  `update public.barber_reliability_events set booking_id=null where id=${q(fourth)}`,
  `delete from public.barber_reliability_events where id=${q(fourth)}`,
  'begin; truncate public.barber_reliability_events cascade; rollback;',
])
  assert.throws(() => query(statement), /append.only/i);
assert.equal(
  query(
    `select count(*) from public.audit_logs where id=${q(suspended.body.auditLogId)} and actor_id=${admin}`,
  ),
  '1',
);
pass(
  'Cross-barber event API denial, forged admin RPC denial and immutable SQL event history.',
);

const boundary = snapshot();
const future = q(boundary.override_until);
assert.equal(
  query(
    `select level from private.reliability_at(${barber},${future}::timestamptz-interval '1 microsecond')`,
  ),
  'restricted',
);
assert.equal(
  query(`select level from private.reliability_at(${barber},${future})`),
  'limited',
);
const cooldown = q(boundary.cooldown_until);
assert.equal(
  query(
    `select available_now_allowed from private.barber_booking_eligibility(${barber},${cooldown}::timestamptz-interval '1 microsecond')`,
  ),
  'f',
);
assert.equal(
  query(
    `select available_now_allowed from private.barber_booking_eligibility(${barber},${cooldown})`,
  ),
  't',
);
pass(
  'Read-side eligibility recovers at the exact microsecond boundary without the scheduler.',
);

// Acquire the actual parent row in the restriction transaction, then
// issue a real API acceptance while its transaction is still open.
for (let round = 0; round < 3; round++) {
  const request = randomUUID();
  query(`insert into public.booking_requests(id,client_id,barber_id,booking_type,status,expires_at)
    values (${q(request)},${client},${barber},'scheduled','pending',clock_timestamp()+interval '1 minute')`);
  const lock = q(randomUUID());
  const writer = parallelQuery(`
    begin;
    select set_config('request.jwt.claims','{"role":"service_role"}',true);
    select public.apply_barber_reliability_admin(${admin},${barber},'suspended','Synthetic race.',null);
    select pg_advisory_xact_lock(hashtextextended(${lock},0));
    select pg_sleep(1);
    commit;
  `);
  const marker = `select not pg_try_advisory_xact_lock(hashtextextended(${lock},0))`;
  const deadline = performance.now() + 5_000;
  while (query(marker) !== 't') {
    assert.ok(
      performance.now() < deadline,
      'Restriction transaction did not acquire lock.',
    );
    await delay(25);
  }
  const [accept] = await Promise.all([
    rpc('accept_booking_request', service, {
      p_barber_id: users.barberA,
      p_request_id: request,
    }),
    writer,
  ]);
  assert.equal(accept.status, 409);
  assert.equal(accept.body.message, 'barber_unavailable');
  assert.equal(
    query(`select status from public.booking_requests where id=${q(request)}`),
    'pending',
  );
  assert.equal((await adminChange('restricted')).status, 200);
}
pass(
  'Three parallel restriction-versus-acceptance races serialize on the parent; no booking is created by a blocked acceptance.',
);

const category = randomUUID();
const area = 'sal:2021:' + randomUUID();
const directory = 'TEST-' + randomUUID();
query(`
  insert into public.public_areas(id,code,label,vintage,source_url,attribution,archive_sha256,boundary)
    values (${q(area)},${q(area)},'Synthetic area',2021,'https://example.invalid/area','Synthetic QA','${'a'.repeat(64)}',
      'SRID=4326;MULTIPOLYGON(((145.1 -38.3,145.3 -38.3,145.3 -38.1,145.1 -38.1,145.1 -38.3)))');
  update public.barber_profiles set display_name='Synthetic barber',bio='Fixture profile',years_experience=3,
    public_area_id=${q(area)},service_radius_km=10 where id in (${barber},${other});
  update public.barber_profiles set service_area=extensions.st_project(${point},2400,0)
    where id=${other};
  update public.available_now_sessions set public_area_id=${q(area)} where id=${session};
  insert into public.available_now_sessions(barber_id,location,status,location_source,radius_km,available_until,public_area_id)
    values (${other},extensions.st_project(${point},2400,0),'active','gps',10,clock_timestamp()+interval '1 hour',${q(area)});
  insert into private.stripe_connect_accounts(barber_id,platform_account_id,stripe_account_id,account_status,charges_enabled,payouts_enabled)
    select id,'acct_FixturePlatform','acct_Test'||replace(id::text,'-',''),'verified',true,true
    from public.barber_profiles where id in (${barber},${other});
  insert into public.service_categories(id,slug,display_name,description,display_order,min_price_cents,max_price_cents)
    values (${q(category)},${q('fixture-' + category)},'Synthetic cut','',0,2000,15000);
  insert into public.barber_services(barber_id,service_category_id,price_cents)
    values (${barber},${q(category)},4500),(${other},${q(category)},5000);
  insert into private.address_directory(id,line1,line1_long,suburb,state,postcode,unit,location)
    values (${q(directory)},'Synthetic QA','Synthetic QA','Synthetic area','VIC','3999','',${point});
  update public.client_addresses set directory_id=${q(directory)},label='Synthetic',line1='Synthetic QA',suburb='Synthetic area',state='VIC',postcode='3999',unit='',access_notes='' where id=${address};
  update public.client_profiles set display_name='Synthetic client',mobile='+61400000142' where id=${client};
`);
const requestBody = {
  barberId: users.barberA,
  serviceCategoryId: category,
  clientAddressId: address.slice(1, -1),
};
const scheduledFor = new Date(Date.now() + 48 * 3_600_000).toISOString();
const requestBooking = (bookingType) =>
  post('/functions/v1/create-booking-request', tokens.clientA, {
    ...requestBody,
    bookingType,
    ...(bookingType === 'scheduled' ? { scheduledFor } : {}),
  });
const startSession = () =>
  post('/functions/v1/start-available-now-session', tokens.barberA, {
    locationSource: 'gps',
    lat: -38.2,
    lng: 145.2,
    radiusKm: 10,
    availableUntil: new Date(Date.now() + 3_600_000).toISOString(),
  });
const expectUnavailable = async (result) => {
  const reply = await result;
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, 'barber_unavailable');
};
await expectUnavailable(startSession());
await expectUnavailable(requestBooking('available_now'));
assert.equal((await requestBooking('scheduled')).status, 200);

const discovery = createDiscoveryHandler({
  supabaseUrl: stack.API_URL,
  anonKey: stack.ANON_KEY,
  serviceRoleKey: service,
  cursorKey: randomBytes(32).toString('base64url'),
});
async function search(bookingType, cursor = null) {
  const reply = await discovery(
    new Request('http://127.0.0.1/functions/v1/search-available-now-barbers', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + tokens.clientA,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bookingType,
        serviceCategoryId: category,
        lat: -38.2,
        lng: 145.2,
        radiusKm: 10,
        limit: 1,
        cursor,
        ...(bookingType === 'scheduled' ? { scheduledFor } : {}),
      }),
    }),
  );
  assert.equal(reply.status, 200);
  const page = await reply.json();
  for (const row of page.results) {
    assert.deepEqual(Object.keys(row).sort(), [
      'approximateArea',
      'availableUntil',
      'barberId',
      'displayName',
      'distanceBand',
      'photoUrl',
      'priceCents',
      'rating',
      'ratingCount',
    ]);
  }
  return page;
}
assert.equal((await search('available_now')).nextCursor, null);
for (const type of ['available_now', 'scheduled']) {
  // The source offence remains current. Place the materialized cooldown just
  // past its boundary to exercise the unchanged consumers while pg_cron lags.
  query(`update public.barber_reliability_state set cooldown_until=clock_timestamp()-interval '1 second',
    next_recovery_at=clock_timestamp()-interval '1 second' where id=${barber}`);
  const first = await search(type);
  assert.equal(first.results[0].barberId, users.barberB);
  assert.match(first.nextCursor, /^v1\./);
  const second = await search(type, first.nextCursor);
  assert.equal(second.results[0].barberId, users.barberA);
  assert.equal(second.nextCursor, null);
}

assert.equal((await adminChange('suspended')).status, 200);
await expectUnavailable(startSession());
await expectUnavailable(requestBooking('available_now'));
await expectUnavailable(requestBooking('scheduled'));
for (const type of ['available_now', 'scheduled']) {
  const page = await search(type);
  assert.equal(page.results[0].barberId, users.barberB);
  assert.equal(page.nextCursor, null);
}
pass(
  'Live activation and booking request denials, Scheduled availability during cooldown, and restricted-last pagination in both search types.',
);
