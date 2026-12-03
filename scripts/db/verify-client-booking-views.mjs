import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import {
  clientBookingDetailSchema,
  clientBookingPageSchema,
  clientBookingRequestSchema,
  clientBookingUpdatesPageSchema,
} from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody, makeUsers } from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';
import { localStatus } from './local-api.mjs';
import { queryLocal } from './verify.mjs';

const project = 'quicktrimr_bookings_test';
const workdir = process.argv[2];
assert.ok(workdir, 'Pass a disposable QuickTrimr bookings test workdir.');
const config = readFileSync(`${workdir}/supabase/config.toml`, 'utf8');
assert.match(config, /^project_id = "quicktrimr_bookings_test"$/m);
const stack = localStatus({ workdir, port: 58321 });
const sql = (statement) => queryLocal(statement, project);
const { users, tokens } = await makeUsers(stack);
const client = q(users.clientA);
const other = q(users.clientB);
const barber = q(users.barberA);
const address = q(randomUUID());
const location = "'SRID=4326;POINT(151.2 -33.8)'::extensions.geography";
const price = 4503;

const rpc = (name, body, token = tokens.clientA) =>
  apiJson(stack, '/rest/v1/rpc/' + name, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });

function expectStatus(result, status, step) {
  assert.equal(
    result.status,
    status,
    `${step} (${result.body?.code ?? 'no error code'})`,
  );
}

async function list(segment, cursor = null, token = tokens.clientA) {
  const result = await rpc(
    'list_client_bookings',
    { p_segment: segment, p_cursor: cursor },
    token,
  );
  expectStatus(result, 200, 'Owner list');
  return clientBookingPageSchema.parse(result.body);
}

async function detail(id) {
  const result = await rpc('get_client_booking', { p_booking_id: id });
  expectStatus(result, 200, 'Owner detail');
  return clientBookingDetailSchema.parse(result.body);
}

function request({ owner = client, status, legacy = false }) {
  const id = randomUUID();
  sql(`insert into public.booking_requests
    (id,client_id,barber_id,booking_type,status,expires_at)
    values (${q(id)},${owner},${barber},'available_now',${q(status)},
      ${legacy ? 'null' : "now() + interval '1 hour'"});`);
  return id;
}

function booking({ status, hours, state, owner = client }) {
  const id = randomUUID();
  const requestId = randomUUID();
  const paymentId = randomUUID();
  const discriminator = id.replaceAll('-', '');
  const captured = state === 'captured';
  sql(`begin;
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,expires_at)
      values(${q(requestId)},${owner},${barber},'scheduled','accepted',
        now()+make_interval(hours=>${hours}),now()+interval '30 minutes');
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
      commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(id)},${q(requestId)},${owner},${barber},'scheduled',${q(status)},
        ${price},20,${price},900,3603);
    insert into public.booking_status_history(booking_id,to_status,reason,created_at)
      values(${q(id)},${q(status)},'Synthetic booking views check',now()-interval '1 minute');
    ${
      owner === client
        ? `
    insert into private.booking_request_snapshots(request_id,service_price_cents,commission_pct_snapshot,gross_cents,
      commission_cents,barber_net_cents,cancellation_refund_pct,cancellation_inconvenience_pct,late_cancel_window_hours,
      client_address_id,address_snapshot,address_location,client_snapshot,barber_snapshot,service_snapshot,created_at)
      values(${q(requestId)},${price},20,${price},900,3603,75,25,12,${address},
      '{"line1":"10 Example Street","suburb":"Sydney","state":"NSW","postcode":"2000","accessNotes":"private access note"}',
      ${location},'{"mobile":"private contact"}','{"displayName":"Jamie"}','{"displayName":"Haircut"}',now());
    `
        : ''
    }
    ${
      state
        ? `
    insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,
      refunded_cents,stripe_payment_intent_id,authorisation_expires_at,recovery_deadline,
      stripe_charge_id,stripe_balance_transaction_id,processing_fee_cents)
      values(${q(paymentId)},${q(requestId)},${q(id)},${q(state)},${price},900,3603,0,
      ${q('pi_BookingViews' + discriminator)},now()+interval '1 day',
      ${state === 'capture_failed' ? "now()+interval '1 hour'" : 'null'},
      ${captured ? `${q('ch_BookingViews' + discriminator)},${q('txn_BookingViews' + discriminator)},100` : 'null,null,null'});
    `
        : ''
    }
    ${
      captured
        ? `
    insert into private.payment_capture_events(payment_id,booking_id,outcome)
      values(${q(paymentId)},${q(id)},'captured');
    `
        : ''
    }
    commit;`);
  return { id, requestId, paymentId };
}

sql(`begin;
  insert into public.profiles(id,role,verification_status) values
    (${client},'client','not_started'),(${other},'client','not_started'),(${barber},'barber','verified');
  insert into public.client_profiles(id) values(${client}),(${other});
  insert into public.barber_profiles(id,service_area) values(${barber},${location});
  insert into public.client_addresses(id,client_id,location) values(${address},${client},${location});
  commit;`);

const pending = request({ status: 'pending' });
const declined = request({ status: 'declined', legacy: true });
const cancelled = request({ status: 'cancelled' });
const hidden = request({ owner: other, status: 'pending' });
const future = booking({
  status: 'paid_confirmed',
  state: 'captured',
  hours: 3,
});
const later = booking({ status: 'paid_confirmed', hours: 8 });
const inProgress = booking({ status: 'paid_confirmed', hours: -1 });
const held = booking({
  status: 'accepted_pending_payment',
  state: 'capture_pending',
  hours: 4,
});
const failed = booking({
  status: 'accepted_pending_payment',
  state: 'capture_failed',
  hours: 3,
});
const disputed = booking({ status: 'disputed', hours: 3 });
const prompted = booking({ status: 'completion_prompt_sent', hours: -2 });
const done = booking({ status: 'completed_by_client', hours: -3 });
const someoneElses = booking({
  owner: other,
  status: 'paid_confirmed',
  hours: 3,
});

const active = await list('active');
assert.deepEqual(
  new Set(active.items.map(({ id }) => id)),
  new Set([
    pending,
    inProgress.id,
    held.id,
    failed.id,
    disputed.id,
    prompted.id,
  ]),
);
assert.deepEqual(
  active.items.map(({ statusChangedAt }) => Date.parse(statusChangedAt)),
  active.items
    .map(({ statusChangedAt }) => Date.parse(statusChangedAt))
    .sort((a, b) => b - a),
);
assert.equal(
  active.items.find(({ id }) => id === pending)?.status,
  'requested',
);
assertRawBody(
  (await list('upcoming')).items.map(({ id }) => id),
  [future.id, later.id],
  'Upcoming order',
);
assertRawBody(
  (await list('past')).items.map(({ id }) => id),
  [cancelled, declined, done.id],
  'Past order',
);
assertRawBody(
  (await list('active', null, tokens.clientB)).items.map(({ id }) => id),
  [hidden],
  'Other client scope',
);
assertRawBody(
  (await list('upcoming', null, tokens.clientB)).items.map(({ id }) => id),
  [someoneElses.id],
  'Other client appointments',
);

const legacy = await rpc('get_client_booking_request', {
  p_request_id: declined,
});
expectStatus(legacy, 200, 'Historic request shortcut');
assert.equal(clientBookingRequestSchema.parse(legacy.body).expiresAt, null);
const bookInput = { p_booking_id: future.id };
const absent = await rpc('get_client_booking', { p_booking_id: randomUUID() });
const crossClient = await rpc('get_client_booking', bookInput, tokens.clientB);
expectStatus(absent, 404, 'Missing booking');
expectStatus(crossClient, 404, 'Other client booking');
assertRawBody(crossClient.body, absent.body, 'Identical detail denial');
for (const [name, input] of [
  ['list_client_bookings', { p_segment: 'active' }],
  ['get_client_booking', bookInput],
]) {
  expectStatus(await rpc(name, input, tokens.barberA), 403, 'Barber denial');
  expectStatus(await rpc(name, input, null), 401, 'Anonymous denial');
}
console.log(
  'PASS owner-only summary/detail, same cross-client and missing response, anonymous and barber denied.',
);

const captured = await detail(future.id);
assert.equal(captured.servicePriceCents, price);
assert.equal(captured.barberName, 'Jamie');
assert.equal(captured.serviceName, 'Haircut');
assert.equal(captured.serviceAddress, '10 Example Street, Sydney NSW 2000');
assert.equal(captured.paymentPresentation, 'captured');
assertRawBody(captured.actions, ['cancel_booking'], 'Captured booking action');
assertRawBody(
  (await detail(later.id)).actions,
  [],
  'Unverified booking actions',
);
assert.ok(!JSON.stringify(captured).includes('private access note'));
assert.ok(!JSON.stringify(captured).includes('private contact'));
assert.ok(!JSON.stringify(captured).includes('pi_BookingViews'));
const capturedPreview = await rpc(
  'read_booking_cancellation_terms',
  {
    p_booking_id: future.id,
    p_actor_id: users.clientA,
  },
  stack.SERVICE_ROLE_KEY,
);
expectStatus(capturedPreview, 200, 'Existing cancellation preview');
assert.equal(capturedPreview.body.capturedCents, price);

sql(
  `insert into public.disputes(booking_id,status) values(${q(future.id)},'open');`,
);
assertRawBody(
  (await detail(future.id)).actions,
  [],
  'Open dispute cancels eligibility',
);
expectStatus(
  await rpc(
    'read_booking_cancellation_terms',
    {
      p_booking_id: future.id,
      p_actor_id: users.clientA,
    },
    stack.SERVICE_ROLE_KEY,
  ),
  409,
  'Blocked cancellation preview agrees with the action list',
);

const processing = await detail(held.id);
assert.equal(processing.status, 'accepted_pending_payment');
assert.equal(processing.paymentPresentation, 'held');
assertRawBody(processing.actions, [], 'Capture in progress');
const recovery = await detail(failed.id);
assert.equal(recovery.status, 'accepted_pending_payment');
assert.equal(recovery.paymentPresentation, 'capture_failed');
assert.ok(recovery.recoveryEndsAt);
assertRawBody(
  recovery.actions,
  ['retry_payment'],
  'Failed capture in recovery window',
);
sql(
  `update public.payments set recovery_deadline = now()-interval '1 second' where id=${q(failed.paymentId)};`,
);
assertRawBody(
  (await detail(failed.id)).actions,
  [],
  'Expired recovery actions',
);
console.log(
  'PASS private snapshot projection, exact cents, verified capture vs hold, cancellation and recovery eligibility.',
);

sql(`insert into public.booking_requests (client_id,barber_id,booking_type,status,created_at,updated_at)
  select ${client},${barber},'available_now','expired',now()-interval '1 day',now()-interval '1 day'
  from generate_series(1,22);`);
const first = await list('past');
assert.equal(first.items.length, 20);
assert.ok(first.nextCursor);
const second = await list('past', first.nextCursor);
assert.equal(second.items.length, 5);
assert.equal(second.nextCursor, null);
assert.equal(
  new Set([...first.items, ...second.items].map(({ id }) => id)).size,
  25,
);
const ties = [...first.items.slice(3), ...second.items].map(({ id }) => id);
assert.deepEqual(ties, ties.toSorted());
expectStatus(
  await rpc('list_client_bookings', {
    p_segment: 'active',
    p_cursor: first.nextCursor,
  }),
  422,
  'Cross-segment cursor',
);
expectStatus(
  await rpc('list_client_bookings', {
    p_segment: 'past',
    p_cursor: { ...first.nextCursor, sortAt: 'infinity' },
  }),
  422,
  'Invalid cursor',
);
console.log(
  'PASS three segments, deduplication, chronological order and stable 20-row cursor paging.',
);

sql(`update public.bookings set status='on_the_way' where id=${q(future.id)};
     insert into public.booking_status_history (booking_id,from_status,to_status,reason)
     values (${q(future.id)},'paid_confirmed','on_the_way','Synthetic in-app update');`);
const readUpdates = (cursor, token = tokens.clientA) =>
  rpc('list_client_booking_updates', { p_cursor: cursor }, token);
const firstUpdates = await readUpdates(null);
expectStatus(firstUpdates, 200, 'Owner notifications');
const updates = clientBookingUpdatesPageSchema.parse(firstUpdates.body);
assert.equal(updates.items.length, 20);
assert.ok(updates.nextCursor);
const remainingUpdates = clientBookingUpdatesPageSchema.parse(
  (await readUpdates(updates.nextCursor)).body,
);
const timeline = [...updates.items, ...remainingUpdates.items];
assert.equal(remainingUpdates.nextCursor, null);
assert.equal(
  new Set(timeline.map(({ id, kind }) => `${kind}:${id}`)).size,
  timeline.length,
);
assertRawBody(
  timeline.map(({ occurredAt }) => occurredAt),
  timeline
    .map(({ occurredAt }) => occurredAt)
    .toSorted((a, b) => Date.parse(b) - Date.parse(a)),
  'Newest events first',
);
assert.ok(
  timeline.some(
    (row) =>
      row.targetId === held.id && row.status === 'accepted_pending_payment',
  ),
);
assert.ok(
  timeline.some(
    (row) =>
      row.targetId === declined &&
      row.kind === 'request' &&
      row.status === 'declined',
  ),
);
assertRawBody(
  timeline.filter((row) => row.targetId === future.id).map((row) => row.status),
  ['on_the_way', 'paid_confirmed'],
  'Keep earlier booking milestones',
);
assert.ok(
  !timeline.some((row) =>
    [hidden, pending, someoneElses.id].includes(row.targetId),
  ),
);
const otherUpdates = clientBookingUpdatesPageSchema.parse(
  (await readUpdates(null, tokens.clientB)).body,
);
assertRawBody(
  otherUpdates.items.map(({ targetId }) => targetId),
  [someoneElses.id],
  'Other client only sees their events',
);
expectStatus(
  await readUpdates(null, tokens.barberA),
  403,
  'Barber updates denied',
);
expectStatus(await readUpdates(null, null), 401, 'Signed-out updates denied');
expectStatus(
  await readUpdates({ ...updates.nextCursor, occurredAt: 'infinity' }),
  422,
  'Invalid update cursor',
);
console.log(
  'PASS recent owned notification history, strict public fields, event links, denial and stable pagination.',
);
