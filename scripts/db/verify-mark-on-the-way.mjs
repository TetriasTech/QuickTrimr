import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { BOOKING_STATUS } from '../../packages/shared/src/index.ts';
import { clientBookingDetailSchema } from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody, makeUsers } from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';
import { localStatus } from './local-api.mjs';
import { queryLocal } from './verify.mjs';

const project = 'quicktrimr_on_way_test';
const workdir = process.argv[2];
assert.ok(workdir, 'Pass the isolated on-the-way test workdir.');
assert.match(
  readFileSync(`${workdir}/supabase/config.toml`, 'utf8'),
  /^project_id = "quicktrimr_on_way_test"$/m,
);
const stack = localStatus({ workdir, port: 59321 });
const sql = (statement) => queryLocal(statement, project);
const { users, tokens } = await makeUsers(stack, {
  additional: ['admin'],
  adversarialMetadata: true,
});
const barber = q(users.barberA);
const client = q(users.clientA);
const session = q(randomUUID());

sql(`begin;
  insert into public.profiles(id,role,verification_status) values
    (${client},'client','not_started'),(${q(users.clientB)},'client','not_started'),
    (${barber},'barber','verified'),(${q(users.barberB)},'barber','verified'),
    (${q(users.admin)},'admin','not_started');
  insert into public.client_profiles(id) values(${client}),(${q(users.clientB)});
  insert into public.barber_profiles(id,display_name) values(${barber},'QA Barber'),(${q(users.barberB)},'QA Other Barber');
  insert into public.available_now_sessions(id,barber_id,location,status)
    values(${session},${barber},'SRID=4326;POINT(151.2 -33.8)'::extensions.geography,'expired');
  commit;`);

function fixture({
  status = 'paid_confirmed',
  kind = 'scheduled',
  minutes = 60,
  requestStatus = 'accepted',
  paymentStatus = 'captured',
  proof = true,
} = {}) {
  const id = randomUUID();
  const requestId = randomUUID();
  const paymentId = randomUUID();
  const providerSuffix = paymentId.replaceAll('-', '');
  const immediate = kind === 'available_now';
  const captured = paymentStatus === 'captured';
  sql(`begin;
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,expires_at,available_now_session_id)
      values(${q(requestId)},${client},${barber},${q(kind)},${q(requestStatus)},
        ${immediate ? 'null' : `clock_timestamp()+make_interval(mins=>${minutes})`},
        now()+interval '30 minutes',${immediate ? session : 'null'});
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
      commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(id)},${q(requestId)},${client},${barber},${q(kind)},${q(status)},4503,20,4503,900,3603);
    insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,
      refunded_cents,stripe_payment_intent_id,authorisation_expires_at,stripe_charge_id,stripe_balance_transaction_id,processing_fee_cents)
      values(${q(paymentId)},${q(requestId)},${q(id)},${q(paymentStatus)},4503,900,3603,0,
        ${q('pi_OnWay' + providerSuffix)},now()+interval '1 day',
        ${captured ? `${q('ch_OnWay' + providerSuffix)},${q('txn_OnWay' + providerSuffix)},100` : 'null,null,null'});
    ${
      proof && captured
        ? `insert into private.payment_capture_events(payment_id,booking_id,outcome)
      values(${q(paymentId)},${q(id)},'captured');`
        : ''
    }
    commit;`);
  return { id, paymentId };
}

function post(path, body, token) {
  return apiJson(stack, path, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
const mark = (body, token = tokens.barberA) =>
  post('/functions/v1/mark-on-the-way', body, token);
const rpc = (name, id, token) =>
  post(`/rest/v1/rpc/${name}`, { p_booking_id: id }, token);
const unavailable = (id) => ({
  bookingId: id,
  status: 'on_the_way',
  etaMinutes: null,
  etaUnavailable: true,
});
const expectedError = (status, error) => ({ status, body: { error } });

function assertEffects(id, status, count) {
  const effects = JSON.parse(
    sql(`select jsonb_build_object(
    'status', (select status from public.bookings where id=${q(id)}),
    'history', (select coalesce(jsonb_agg(jsonb_build_array(from_status,to_status,actor_id,actor_role,reason)), '[]')
      from public.booking_status_history where booking_id=${q(id)}),
    'audit', (select coalesce(jsonb_agg(jsonb_build_array(actor_id,actor_role,entity_type,previous_value,new_value,reason,metadata)), '[]')
      from public.audit_logs where entity_id=${q(id)} and action='booking.on_the_way'),
    'event', (select coalesce(jsonb_agg(to_jsonb(e)-'created_at'), '[]')
      from private.booking_on_the_way_events e where booking_id=${q(id)}));`),
  );
  assertRawBody(
    effects,
    {
      status,
      history: count
        ? [
            [
              'paid_confirmed',
              'on_the_way',
              users.barberA,
              'barber',
              'RULE-ETA-06',
            ],
          ]
        : [],
      audit: count
        ? [
            [
              users.barberA,
              'barber',
              'bookings',
              { status: 'paid_confirmed' },
              { status: 'on_the_way' },
              'RULE-ETA-06',
              null,
            ],
          ]
        : [],
      event: count ? [{ booking_id: id, client_id: users.clientA }] : [],
    },
    'Atomic effects and minimal payloads',
  );
}

const job = fixture({ kind: 'available_now' });
const booking = { bookingId: job.id };
for (const token of [null, 'invalid-jwt', stack.ANON_KEY])
  assert.equal((await mark(booking, token)).status, 401);
for (const token of [tokens.clientA, tokens.admin])
  assertRawBody(
    await mark(booking, token),
    expectedError(403, 'forbidden'),
    'Stored role denial',
  );
for (const id of [job.id, randomUUID()])
  assertRawBody(
    await mark({ bookingId: id }, tokens.barberB),
    expectedError(404, 'booking_not_found'),
    'Foreign booking equivalent to missing',
  );
for (const [body, field] of [
  [{ bookingId: 'invalid-id' }, 'bookingId'],
  [{ ...booking, lat: -37, lng: 144 }, '_request'],
]) {
  const rejected = await mark(body);
  assert.equal(rejected.status, 422);
  assert.equal(rejected.body.error, 'validation_failed');
  assert.equal(typeof rejected.body.fields[field], 'string');
  assertRawBody(
    Object.keys(rejected.body.fields),
    [field],
    'Safe field-level error',
  );
}
assert.equal(
  (await rpc('mark_booking_on_the_way', job.id, tokens.clientA)).status,
  403,
);
assert.equal(
  (await rpc('mark_booking_on_the_way', job.id, tokens.barberB)).status,
  404,
);
assert.equal((await rpc('mark_booking_on_the_way', job.id, null)).status, 401);
assertEffects(job.id, 'paid_confirmed', 0);
console.log(
  'PASS signed-out and invalid JWT denial, stored role, assigned ownership, validation and direct RPC denial.',
);

for (const status of BOOKING_STATUS.filter(
  (value) => value !== 'paid_confirmed',
)) {
  const { id } = fixture({ status });
  const error =
    status === 'on_the_way'
      ? 'already_on_the_way'
      : 'invalid_status_transition';
  assertRawBody(
    await mark({ bookingId: id }),
    expectedError(409, error),
    status,
  );
  assertEffects(id, status, 0);
}
const disputed = fixture();
sql(
  `insert into public.disputes(booking_id,status) values(${q(disputed.id)},'open');`,
);
const reviewed = fixture();
sql(`insert into private.stripe_payment_reviews(payment_id,source,object_id,observed_cents,provider_status)
  values(${q(reviewed.paymentId)},'bank_dispute',${q('dp_' + reviewed.paymentId.replaceAll('-', ''))},4503,'needs_response');`);
const mismatched = fixture();
sql(
  `update public.payments set gross_cents=4504,barber_net_cents=3604 where id=${q(mismatched.paymentId)};`,
);
for (const { id } of [
  disputed,
  reviewed,
  fixture({ proof: false }),
  fixture({ requestStatus: 'cancelled' }),
  fixture({ paymentStatus: 'requires_authorisation' }),
  mismatched,
  fixture({ minutes: 180 }),
]) {
  assertRawBody(
    await mark({ bookingId: id }),
    expectedError(409, 'invalid_status_transition'),
    'Eligibility denial',
  );
  assertEffects(id, 'paid_confirmed', 0);
}
console.log(
  'PASS all illegal statuses, request and capture proof, mismatched amount, open dispute, review hold and too-early Scheduled denial.',
);

const comparison = JSON.parse(
  sql(`with config as (
    select (value #>> '{}')::integer as lead from private.platform_config where key='barber_booking_details_lead_min'
  ), edge as (select lead, statement_timestamp() + make_interval(mins=>lead) as appointment from config)
  select jsonb_build_array(
    private.barber_booking_service_window('scheduled', appointment + interval '1 microsecond', lead, statement_timestamp()),
    private.barber_booking_service_window('scheduled', appointment, lead, statement_timestamp()),
    private.barber_booking_service_window('scheduled', appointment - interval '1 microsecond', lead, statement_timestamp())) from edge;`),
);
assertRawBody(
  comparison,
  [false, true, true],
  'Exact Scheduled service window',
);
const configured = fixture({ minutes: 60 });
sql(
  "update private.platform_config set value='30' where key='barber_booking_details_lead_min';",
);
try {
  assertRawBody(
    await mark({ bookingId: configured.id }),
    expectedError(409, 'invalid_status_transition'),
    'Live configured window',
  );
} finally {
  sql(
    "update private.platform_config set value='120' where key='barber_booking_details_lead_min';",
  );
}
assertRawBody(
  await mark({ bookingId: configured.id }),
  { status: 200, body: unavailable(configured.id) },
  'Scheduled inside window',
);
assertEffects(configured.id, 'on_the_way', 1);
console.log(
  'PASS exact Scheduled cutoff, server config change and eligible Scheduled endpoint call.',
);

assertRawBody(
  await mark(booking),
  { status: 200, body: unavailable(job.id) },
  'Available Now and no location response',
);
const ownerDetail = await rpc('get_client_booking', job.id, tokens.clientA);
assert.equal(ownerDetail.status, 200);
assert.equal(
  clientBookingDetailSchema.parse(ownerDetail.body).status,
  'on_the_way',
);
assert.equal(
  (await rpc('get_client_booking', job.id, tokens.clientB)).status,
  404,
);
assertRawBody(
  await mark(booking),
  expectedError(409, 'already_on_the_way'),
  'Consistent repeat',
);
assertEffects(job.id, 'on_the_way', 1);
for (let round = 0; round < 4; round++) {
  const { id } = fixture();
  const responses = await Promise.all(
    Array.from({ length: 5 }, () => mark({ bookingId: id })),
  );
  assert.equal(responses.filter(({ status }) => status === 200).length, 1);
  for (const result of responses) {
    assertRawBody(
      result,
      result.status === 200
        ? { status: 200, body: unavailable(id) }
        : expectedError(409, 'already_on_the_way'),
      'Parallel mark response',
    );
  }
  assertEffects(id, 'on_the_way', 1);
}
console.log(
  'PASS Available Now, client detail read, sequential repeat and four five-way races with one status, history, audit and notice.',
);

const rollback = fixture();
sql(`insert into private.booking_on_the_way_events(booking_id,client_id,created_at)
  values(${q(rollback.id)},${client},clock_timestamp());`);
assertRawBody(
  await mark({ bookingId: rollback.id }),
  expectedError(500, 'internal_error'),
  'Event failure',
);
assert.equal(
  sql(`select concat_ws(':',status,
  (select count(*) from public.booking_status_history where booking_id=${q(rollback.id)}),
  (select count(*) from public.audit_logs where entity_id=${q(rollback.id)}))
  from public.bookings where id=${q(rollback.id)};`),
  'paid_confirmed:0:0',
);

assert.equal(
  sql(
    "select relrowsecurity from pg_class where oid='private.booking_on_the_way_events'::regclass;",
  ),
  't',
);
for (const role of ['anon', 'authenticated', 'service_role']) {
  for (const operation of ['select', 'insert', 'update', 'delete']) {
    assert.equal(
      sql(
        `select has_table_privilege('${role}', 'private.booking_on_the_way_events', '${operation}');`,
      ),
      'f',
    );
  }
}
for (const token of [
  tokens.clientA,
  tokens.clientB,
  tokens.barberA,
  tokens.barberB,
  tokens.admin,
]) {
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const result = await apiJson(
      stack,
      '/rest/v1/booking_on_the_way_events',
      token,
      {
        method,
        headers: { 'accept-profile': 'private', 'content-profile': 'private' },
        ...(['POST', 'PATCH'].includes(method)
          ? { body: JSON.stringify({ booking_id: job.id }) }
          : {}),
      },
    );
    assert.equal(
      result.status,
      406,
      `Private durable event REST ${method} denial.`,
    );
  }
}
assertEffects(job.id, 'on_the_way', 1);
console.log(
  'PASS event-write rollback, durable event RLS, and event reads and writes denied through REST.',
);

if (process.argv.includes('--arrival')) await verifyArrival();

async function verifyArrival() {
  const arrive = (bookingId, token = tokens.barberA, extra = {}) =>
    post('/functions/v1/mark-arrived', { bookingId, ...extra }, token);
  const detail = async (id, token = tokens.barberA) => {
    const result = await post(
      '/rest/v1/rpc/get_barber_booking',
      {
        p_booking_id: id,
        p_include_client: true,
        p_include_travel_actions: true,
      },
      token,
    );
    assert.equal(result.status, 200);
    return result.body;
  };
  const trip = fixture({ kind: 'available_now' });
  const optedIn = await detail(trip.id);
  assert.ok(optedIn.actions.includes('mark_on_the_way'));
  const legacy = await rpc('get_barber_booking', trip.id, tokens.barberA);
  assert.equal(legacy.status, 200);
  assertRawBody(
    legacy.body,
    { ...optedIn, actions: [] },
    'Legacy booking RPC response',
  );
  const legacyRedacted = await post(
    '/rest/v1/rpc/get_barber_booking',
    {
      p_booking_id: trip.id,
      p_include_client: false,
    },
    tokens.barberA,
  );
  assertRawBody(legacyRedacted, legacy, 'Legacy redacted booking RPC');
  assert.ok(
    !(await detail(fixture({ minutes: 180 }).id)).actions.includes(
      'mark_on_the_way',
    ),
  );
  assert.ok(
    !(await detail(fixture({ proof: false }).id)).actions.includes(
      'mark_on_the_way',
    ),
  );
  assertRawBody(
    await arrive(trip.id),
    expectedError(409, 'invalid_status_transition'),
    'Arrival before departure',
  );
  assert.equal((await mark({ bookingId: trip.id })).status, 200);
  assertRawBody(
    (await detail(trip.id)).actions,
    ['mark_arrived'],
    'On-the-way action eligibility',
  );
  assert.equal((await arrive(trip.id, null)).status, 401);
  assert.equal((await arrive(trip.id, 'bad-jwt')).status, 401);
  for (const token of [tokens.clientA, tokens.admin]) {
    assertRawBody(
      await arrive(trip.id, token),
      expectedError(403, 'forbidden'),
      'Role denial',
    );
  }
  assertRawBody(
    await arrive(trip.id, tokens.barberB),
    expectedError(404, 'booking_not_found'),
    'Other barber denial',
  );
  assert.equal(
    (await rpc('mark_booking_arrived', trip.id, tokens.barberB)).status,
    404,
  );
  assert.equal(
    (await rpc('mark_booking_arrived', trip.id, tokens.clientA)).status,
    403,
  );
  for (const [id, extra, field] of [
    ['bad-id', {}, 'bookingId'],
    [trip.id, { lat: -33, lng: 151 }, '_request'],
  ]) {
    const invalid = await arrive(id, tokens.barberA, extra);
    assert.equal(invalid.status, 422);
    assert.equal(invalid.body.error, 'validation_failed');
    assertRawBody(
      Object.keys(invalid.body.fields),
      [field],
      'Arrival field-level validation',
    );
  }

  const unpaid = fixture({ status: 'on_the_way', proof: false });
  const dispute = fixture({ status: 'on_the_way' });
  const hold = fixture({ status: 'on_the_way' });
  sql(`insert into public.disputes(booking_id,status) values (${q(dispute.id)}, 'open');
    insert into private.stripe_payment_reviews(payment_id,source,object_id,observed_cents,provider_status)
      values(${q(hold.paymentId)}, 'bank_dispute', ${q('dp_' + hold.paymentId.replaceAll('-', ''))}, 4503, 'needs_response');`);
  for (const { id } of [
    unpaid,
    dispute,
    hold,
    fixture({ status: 'on_the_way', requestStatus: 'cancelled' }),
  ]) {
    assert.ok(!(await detail(id)).actions.includes('mark_arrived'));
    assertRawBody(
      await arrive(id),
      expectedError(409, 'invalid_status_transition'),
      'Ineligible arrival',
    );
  }
  for (const status of BOOKING_STATUS.filter(
    (status) => status !== 'on_the_way',
  )) {
    const { id } = fixture({ status });
    assert.ok(!(await detail(id)).actions.includes('mark_arrived'));
    assertRawBody(
      await arrive(id),
      expectedError(409, 'invalid_status_transition'),
      status,
    );
  }
  console.log(
    'PASS legacy and opted-in booking reads, arrival API authentication, role and ownership denial, validation, state and payment gates, and eligibility.',
  );

  for (let round = 0; round < 4; round++) {
    const id = round === 0 ? trip.id : fixture({ status: 'on_the_way' }).id;
    const results = await Promise.all(
      Array.from({ length: 5 }, () => arrive(id)),
    );
    assert.equal(results.filter(({ status }) => status === 200).length, 1);
    for (const result of results) {
      assertRawBody(
        result,
        result.status === 200
          ? { status: 200, body: { bookingId: id, status: 'arrived' } }
          : expectedError(409, 'invalid_status_transition'),
        'Parallel arrival',
      );
    }
    const effects = JSON.parse(
      sql(`select jsonb_build_object(
      'history', (select jsonb_agg(jsonb_build_array(from_status,to_status,actor_id,actor_role,reason))
        from public.booking_status_history where booking_id=${q(id)} and to_status='arrived'),
      'audit', (select jsonb_agg(jsonb_build_array(actor_id, actor_role, previous_value, new_value, reason, metadata))
        from public.audit_logs where entity_id=${q(id)} and action='booking.arrived'),
      'newNoticeCount', (select count(*) from private.booking_on_the_way_events where booking_id=${q(id)})
    );`),
    );
    assertRawBody(
      effects,
      {
        history: [
          ['on_the_way', 'arrived', users.barberA, 'barber', 'RULE-ETA-08'],
        ],
        audit: [
          [
            users.barberA,
            'barber',
            { status: 'on_the_way' },
            { status: 'arrived' },
            'RULE-ETA-08',
            null,
          ],
        ],
        newNoticeCount: round === 0 ? 1 : 0,
      },
      'One arrival and safe history and audit',
    );
    const clientRead = await rpc('get_client_booking', id, tokens.clientA);
    assert.equal(clientRead.status, 200);
    assert.equal(
      clientBookingDetailSchema.parse(clientRead.body).status,
      'arrived',
    );
    assert.equal(
      (await rpc('get_client_booking', id, tokens.clientB)).status,
      404,
    );
    assert.ok(!(await detail(id)).actions.includes('mark_arrived'));
  }
  console.log(
    'PASS four five-way arrival races. Owning client read Arrived, and each race produced a single history and audit record.',
  );
}
