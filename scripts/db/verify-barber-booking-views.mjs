import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import {
  barberBookingDetailSchema,
  barberBookingPageSchema,
} from '../../packages/validation/src/index.ts';

import {
  apiJson,
  apiRequest,
  assertRawBody,
  makeUsers,
} from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';
import { localStatus } from './local-api.mjs';
import { queryLocal } from './verify.mjs';

const project = 'quicktrimr_barber_bookings_test';
const workdir = process.argv[2];
assert.ok(workdir, 'Pass the isolated barber booking test workdir.');
assert.match(
  readFileSync(`${workdir}/supabase/config.toml`, 'utf8'),
  /^project_id = "quicktrimr_barber_bookings_test"$/m,
);
const stack = localStatus({ workdir, port: 59321 });
const sql = (statement) => queryLocal(statement, project);
const { users, tokens } = await makeUsers(stack);
const barber = q(users.barberA);
const client = q(users.clientA);
const point = "'SRID=4326;POINT(151.2 -33.8)'::extensions.geography";
const address = q(randomUUID());
const session = q(randomUUID());

sql(`begin;
  insert into public.profiles(id,role,verification_status) values
    (${client},'client','not_started'),(${barber},'barber','verified'),
    (${q(users.barberB)},'barber','verified');
  insert into public.client_profiles(id) values(${client});
  insert into public.barber_profiles(id,service_area) values(${barber},${point}),(${q(users.barberB)},${point});
  insert into public.client_addresses(id,client_id,location) values(${address},${client},${point});
  insert into public.available_now_sessions(id,barber_id,location,status) values(${session},${barber},${point},'expired');
  commit;`);

function fixture({
  status = 'paid_confirmed',
  kind = 'scheduled',
  minutes = 60,
  state = 'captured',
  assigned = barber,
  verified = true,
} = {}) {
  const id = randomUUID();
  const requestId = randomUUID();
  const paymentId = randomUUID();
  const captured = state === 'captured';
  const suffix = paymentId.replaceAll('-', '');
  const availableNow = kind === 'available_now';
  sql(`begin;
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,
      expires_at,available_now_session_id)
      values(${q(requestId)},${client},${assigned},${q(kind)},'accepted',
        ${availableNow ? 'null' : `now()+make_interval(mins=>${minutes})`},
        now()+interval '30 minutes',${availableNow ? session : 'null'});
    insert into private.booking_request_snapshots(request_id,service_price_cents,commission_pct_snapshot,
      gross_cents,commission_cents,barber_net_cents,cancellation_refund_pct,cancellation_inconvenience_pct,
      late_cancel_window_hours,client_address_id,address_snapshot,address_location,client_snapshot,
      barber_snapshot,service_snapshot,notes,created_at)
      values(${q(requestId)},4503,20,4503,900,3603,75,25,12,${address},
        '{"line1":"10 Example Street","unit":"2","suburb":"Sydney","state":"NSW","postcode":"2000","accessNotes":"Synthetic side entry"}',
        ${point},'{"displayName":"Synthetic Client","mobile":"+61400000000"}','{}','{"displayName":"Haircut"}',
        'Internal test request notes',now());
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
      commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(id)},${q(requestId)},${client},${assigned},${q(kind)},${q(status)},4503,20,4503,900,3603);
    insert into public.booking_status_history(booking_id,to_status,reason,created_at)
      values(${q(id)},${q(status)},'Synthetic booking verification',now()-interval '1 minute');
    insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,
      refunded_cents,stripe_payment_intent_id,authorisation_expires_at,stripe_charge_id,
      stripe_balance_transaction_id,processing_fee_cents)
      values(${q(paymentId)},${q(requestId)},${q(id)},${q(state)},4503,900,3603,0,${q('pi_BarberBooking' + suffix)},
        now()+interval '1 day',
        ${captured ? `${q('ch_BarberBooking' + suffix)},${q('txn_BarberBooking' + suffix)},100` : 'null,null,null'});
    ${
      captured && verified
        ? `
    insert into private.payment_capture_events(payment_id,booking_id,outcome)
      values(${q(paymentId)},${q(id)},'captured');`
        : ''
    }
    commit;`);
  return { id, requestId, paymentId };
}

const rpc = (name, input, token = tokens.barberA) =>
  apiJson(stack, '/rest/v1/rpc/' + name, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });
function expectStatus(result, status, step) {
  assert.equal(
    result.status,
    status,
    `${step} (${result.body?.code ?? 'no error code'})`,
  );
}
async function detail(book, include = true) {
  const result = await rpc('get_barber_booking', {
    p_booking_id: book.id,
    p_include_client: include,
  });
  expectStatus(result, 200, 'Barber booking detail');
  return barberBookingDetailSchema.parse(result.body);
}
async function list(segment, cursor = null, token = tokens.barberA) {
  const result = await rpc(
    'list_barber_bookings',
    { p_segment: segment, p_cursor: cursor },
    token,
  );
  expectStatus(result, 200, 'Barber booking list');
  return barberBookingPageSchema.parse(result.body);
}
const forbiddenFields = [
  'client',
  'displayName',
  'phone',
  'address',
  'line1',
  'unit',
  'accessNotes',
  'location',
  'latitude',
  'longitude',
];
function assertRedacted(object) {
  const raw = JSON.stringify(object);
  for (const field of forbiddenFields)
    assert.ok(!raw.includes(`"${field}":`), `Forbidden field ${field}`);
  for (const value of [
    '10 Example Street',
    '+61400000000',
    'Synthetic side entry',
    'Synthetic Client',
  ])
    assert.ok(
      !raw.includes(value),
      'Private fixture value in a redacted response',
    );
}

const active = fixture();
const available = fixture({ kind: 'available_now' });
const later = fixture({ minutes: 180 });
const tomorrow = fixture({ minutes: 1440 });
const unpaid = fixture({
  status: 'accepted_pending_payment',
  state: 'capture_pending',
});
const unverified = fixture({ verified: false });
const finished = fixture({ status: 'completed' });
const awaiting = fixture({ status: 'completed_by_barber' });
const cancelled = fixture({ status: 'cancelled' });
const disputed = fixture({ status: 'disputed' });
const other = fixture({ assigned: q(users.barberB) });

const ownerRecord = await detail(active);
const response = await apiRequest(
  stack,
  '/rest/v1/rpc/get_barber_booking',
  tokens.barberA,
  {
    method: 'POST',
    body: JSON.stringify({ p_booking_id: active.id }),
  },
);
assert.equal(response.status, 200);
assert.ok(response.headers.get('cache-control')?.includes('no-store'));
await response.body?.cancel();
assertRawBody(
  ownerRecord.client,
  {
    displayName: 'Synthetic Client',
    phone: '+61400000000',
    address: {
      line1: '10 Example Street',
      unit: '2',
      suburb: 'Sydney',
      state: 'NSW',
      postcode: '2000',
    },
    accessNotes: 'Synthetic side entry',
  },
  'Allowed exact fields',
);
assert.equal(ownerRecord.grossCents, 4503);
assert.equal(ownerRecord.barberNetCents, 3603);
assertRawBody(
  ownerRecord.actions,
  ['cancel_booking', 'mark_on_the_way'],
  'Paid cancellation action',
);
assert.ok(!JSON.stringify(ownerRecord).includes('Internal test request notes'));
assert.ok(
  (await detail(available)).client,
  'Available Now reveals at verified capture',
);
assertRedacted(await detail(active, false));
for (const booking of [
  later,
  tomorrow,
  unpaid,
  unverified,
  finished,
  awaiting,
  cancelled,
  disputed,
])
  assertRedacted(await detail(booking));
assertRawBody((await detail(unpaid)).actions, [], 'Unpaid actions');
assert.equal((await detail(cancelled)).suburb, 'Sydney');

const unknown = await rpc('get_barber_booking', { p_booking_id: randomUUID() });
const another = await rpc('get_barber_booking', { p_booking_id: other.id });
expectStatus(unknown, 404, 'Missing detail');
expectStatus(another, 404, 'Other barber detail');
assertRawBody(
  another.body,
  unknown.body,
  'Identical visibility for unavailable detail',
);
for (const [name, input] of [
  ['list_barber_bookings', { p_segment: 'active' }],
  ['get_barber_booking', { p_booking_id: active.id }],
]) {
  expectStatus(
    await rpc(name, input, tokens.clientA),
    403,
    'Client role denied',
  );
  expectStatus(await rpc(name, input, null), 401, 'Signed-out role denied');
}
console.log(
  'PASS exact owner-only contacts, capture confirmation, Scheduled redaction and terminal/dispute redaction.',
);

const boundary = JSON.parse(
  sql(`
  select jsonb_build_array(
    private.barber_booking_service_window('scheduled', now()+interval '120 minutes 1 microsecond', 120, now()),
    private.barber_booking_service_window('scheduled', now()+interval '120 minutes', 120, now()),
    private.barber_booking_service_window('scheduled', now()+interval '119 minutes 59 seconds', 120, now()),
    private.barber_booking_service_window('scheduled', null, 120, now())
  );`),
);
assertRawBody(
  boundary,
  [false, true, true, false],
  'Exact server-time boundary',
);

const upcoming = await list('upcoming');
assertRawBody(
  upcoming.items.map(({ id }) => id),
  [later.id, tomorrow.id],
  'Upcoming chronological order',
);
const activeRows = await list('active');
assert.deepEqual(
  new Set(activeRows.items.map(({ id }) => id)),
  new Set([
    active.id,
    available.id,
    unpaid.id,
    unverified.id,
    awaiting.id,
    disputed.id,
  ]),
);
assertRawBody(
  (await list('active', null, tokens.barberB)).items.map(({ id }) => id),
  [other.id],
  'Other barber list',
);
assertRedacted(upcoming);
assertRedacted(activeRows);
for (let index = 0; index < 20; index++)
  fixture({ status: 'completed', state: 'requires_authorisation' });
const first = await list('past');
assert.equal(first.items.length, 20);
assert.ok(first.nextCursor);
const second = await list('past', first.nextCursor);
assert.equal(second.items.length, 2);
assert.equal(second.nextCursor, null);
assert.equal(
  new Set([...first.items, ...second.items].map(({ id }) => id)).size,
  22,
);
assertRedacted(first);
assertRedacted(second);
expectStatus(
  await rpc('list_barber_bookings', {
    p_segment: 'active',
    p_cursor: first.nextCursor,
  }),
  422,
  'Cross-segment cursor rejected',
);
console.log(
  'PASS server-time threshold, bounded pages, assigned-booking isolation and suburb-only summaries.',
);

const requireMobile = createRequire(
  new URL('../../apps/mobile/package.json', import.meta.url),
);
const { createClient } = requireMobile('@supabase/supabase-js');
const clients = [];
async function listen(token, id, report) {
  const supabase = createClient(stack.API_URL, stack.ANON_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  clients.push(supabase);
  await supabase.realtime.setAuth(token);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Realtime channel join timed out.')),
      10000,
    );
    supabase
      .channel('barber-booking:' + id, { config: { private: true } })
      .on('broadcast', { event: 'booking-changed' }, report)
      .subscribe((result) => {
        clearTimeout(timer);
        resolve(result);
      });
  });
}

try {
  let event;
  const changed = new Promise((resolve) => {
    event = resolve;
  });
  assert.equal(await listen(tokens.barberA, active.id, event), 'SUBSCRIBED');
  assert.equal(
    await listen(tokens.barberB, active.id, () => {}),
    'CHANNEL_ERROR',
  );
  assert.equal(
    await listen(tokens.clientA, active.id, () => {}),
    'CHANNEL_ERROR',
  );
  sql(
    `insert into public.disputes(booking_id,status) values(${q(active.id)},'open');`,
  );
  let timeout;
  const expectedEvent = new Promise((_, reject) => {
    timeout = setTimeout(
      () => reject(new Error('No live revocation event received.')),
      10000,
    );
  });
  try {
    const received = await Promise.race([changed, expectedEvent]);
    assert.equal(received.event, 'booking-changed');
    assertRawBody(
      Object.keys(received.payload),
      ['id'],
      'Only the transport event ID is present',
    );
    assertRedacted(received);
  } finally {
    clearTimeout(timeout);
  }
  const afterDispute = await detail(active);
  assertRedacted(afterDispute);
  assertRawBody(
    afterDispute.actions,
    [],
    'Open dispute revokes cancellation action',
  );
  sql(
    `update public.bookings set status='completed_by_barber' where id=${q(available.id)};`,
  );
  assertRedacted(await detail(available));
  console.log(
    'PASS owner-only live refresh, metadata-only event and immediate raw API revocation on dispute or completion.',
  );
} finally {
  await Promise.all(clients.map((client) => client.removeAllChannels()));
}
