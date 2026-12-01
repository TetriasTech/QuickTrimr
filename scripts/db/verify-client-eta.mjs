import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

import {
  clientBookingDetailSchema,
  freshEtaSchema,
} from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody, makeUsers } from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';
import { localStatus } from './local-api.mjs';
import { queryLocal } from './verify.mjs';

const project = 'quicktrimr_client_eta_test';
const workdir = process.argv[2];
assert.ok(workdir, 'Pass the disposable client ETA workdir.');
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_client_eta_test"$/m,
);
const stack = localStatus({ workdir, port: 59321 });
const sql = (statement) => queryLocal(statement, project);
const { users, tokens } = await makeUsers(stack);
const client = q(users.clientA);
const barber = q(users.barberA);
const booking = randomUUID();
const request = randomUUID();
const payment = randomUUID();
const suffix = payment.replaceAll('-', '');
sql(`begin;
  insert into public.profiles(id,role,verification_status,onboarding_completed_at) values
    (${client},'client','not_started',now()),
    (${q(users.clientB)},'client','not_started',now()),
    (${barber},'barber','verified',now()),
    (${q(users.barberB)},'barber','verified',now());
  insert into public.client_profiles(id) values(${client}),(${q(users.clientB)});
  insert into public.barber_profiles(id,display_name) values
    (${barber},'Synthetic ETA Barber'),(${q(users.barberB)},'Other Synthetic Barber');
  insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,expires_at)
    values(${q(request)},${client},${barber},'scheduled','accepted',now()+interval '1 hour',now()+interval '1 hour');
  insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
    commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
    values(${q(booking)},${q(request)},${client},${barber},'scheduled','paid_confirmed',4503,20,4503,900,3603);
  insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,
    refunded_cents,stripe_payment_intent_id,authorisation_expires_at,stripe_charge_id,stripe_balance_transaction_id,processing_fee_cents)
    values(${q(payment)},${q(request)},${q(booking)},'captured',4503,900,3603,0,
      ${q('pi_ClientEta' + suffix)},now()+interval '1 day',${q('ch_ClientEta' + suffix)},${q('txn_ClientEta' + suffix)},100);
  insert into private.payment_capture_events(payment_id,booking_id,outcome)
    values(${q(payment)},${q(booking)},'captured');
  commit;`);

const rpc = (name, token, input = { p_booking_id: booking }) =>
  apiJson(stack, '/rest/v1/rpc/' + name, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });
const read = () => rpc('get_client_booking', tokens.clientA);
const status = async () => {
  const result = await read();
  assert.equal(result.status, 200);
  return clientBookingDetailSchema.parse(result.body).status;
};
const requireMobile = createRequire(
  new URL('../../apps/mobile/package.json', import.meta.url),
);
const { createClient } = requireMobile('@supabase/supabase-js');
const statusTopic = 'client-booking-status:' + booking;
const etaTopic = 'client-booking-eta:' + booking;
const connections = [];
async function listen(token, topic, events) {
  const client = createClient(stack.API_URL, stack.ANON_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  connections.push(client);
  if (token) await client.realtime.setAuth(token);
  const channel = client.channel(topic, {
    config: { private: true, broadcast: { ack: true } },
  });
  channel.on('broadcast', { event: '*' }, ({ event, payload }) =>
    events.push({ event, payload }),
  );
  const joined = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Private channel join timed out.')),
      10_000,
    );
    channel.subscribe((result) => {
      clearTimeout(timer);
      resolve(result);
    });
  });
  return { client, channel, joined };
}

async function waitForEvent(events, length) {
  const deadline = Date.now() + 8000;
  while (events.length < length && Date.now() < deadline) await delay(80);
  assert.equal(
    events.length,
    length,
    'Expected private broadcast was not received.',
  );
  return events.at(-1);
}

async function publish(estimate) {
  const result = await fetch(stack.API_URL + '/realtime/v1/api/broadcast', {
    method: 'POST',
    headers: {
      apikey: stack.SERVICE_ROLE_KEY,
      authorization: 'Bearer ' + stack.SERVICE_ROLE_KEY,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      messages: [
        { topic: etaTopic, event: 'eta', payload: estimate, private: true },
      ],
    }),
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  });
  assert.ok(result.ok, 'Service-only broadcast failed.');
}

const statusEvents = [];
const etaEvents = [];
try {
  assert.equal(await status(), 'paid_confirmed');
  assert.equal(
    (await listen(tokens.clientA, statusTopic, statusEvents)).joined,
    'SUBSCRIBED',
  );
  for (const token of [tokens.clientB, tokens.barberA, null]) {
    const denied = await listen(token, statusTopic, []);
    assert.equal(denied.joined, 'CHANNEL_ERROR');
  }
  assert.equal(
    (await listen(tokens.clientA, etaTopic, [])).joined,
    'CHANNEL_ERROR',
  );

  const departure = await rpc('mark_booking_on_the_way', tokens.barberA);
  assert.equal(departure.status, 200);
  const changed = await waitForEvent(statusEvents, 1);
  assert.equal(changed.event, 'booking-changed');
  assertRawBody(
    Object.keys(changed.payload),
    ['id'],
    'Only the transport ID is sent',
  );
  assert.equal(await status(), 'on_the_way');
  for (const token of [tokens.clientB, tokens.barberA, null])
    assert.equal((await listen(token, etaTopic, [])).joined, 'CHANNEL_ERROR');
  const eta = await listen(tokens.clientA, etaTopic, etaEvents);
  assert.equal(eta.joined, 'SUBSCRIBED');

  const now = Date.now();
  const fixture = {
    bookingId: booking,
    etaMinutes: 9,
    etaUpdatedAt: new Date(now).toISOString(),
    etaExpiresAt: new Date(now + 180000).toISOString(),
  };
  const fakeSend = await eta.channel.send({
    type: 'broadcast',
    event: 'eta',
    payload: fixture,
  });
  assert.notEqual(
    fakeSend,
    'ok',
    'An owning client must not publish estimates.',
  );
  await publish(fixture);
  const received = await waitForEvent(etaEvents, 1);
  assert.equal(received.event, 'eta');
  assertRawBody(
    freshEtaSchema.parse(received.payload),
    fixture,
    'Strict transient ETA fields',
  );
  assert.equal(
    sql(
      `select count(*) from realtime.messages where topic=${q(etaTopic)} and event='eta'`,
    ),
    '0',
  );
  await eta.client.removeChannel(eta.channel);
  const restartedEvents = [];
  assert.equal(
    (await listen(tokens.clientA, etaTopic, restartedEvents)).joined,
    'SUBSCRIBED',
  );
  await delay(600);
  assertRawBody(restartedEvents, [], 'No replay on reconnect');

  const control = (step) =>
    rpc('booking_eta_step', stack.SERVICE_ROLE_KEY, {
      p_booking_id: booking,
      p_barber_id: users.barberA,
      p_step: step,
    });
  assert.equal((await control('start')).status, 200);
  assert.equal((await control('stop')).status, 200);
  const revoked = await waitForEvent(restartedEvents, 1);
  assert.equal(revoked.event, 'eta-unavailable');
  assertRawBody(
    Object.keys(revoked.payload).sort(),
    ['id', 'invalidatedAt'],
    'Revocation metadata only',
  );
  assert.ok(Date.parse(revoked.payload.invalidatedAt) >= now);
  assert.equal(await status(), 'on_the_way');

  const arrival = await rpc('mark_booking_arrived', tokens.barberA);
  assert.equal(arrival.status, 200);
  assert.equal((await waitForEvent(statusEvents, 2)).event, 'booking-changed');
  assert.equal(await status(), 'arrived');
  assert.equal(
    (await listen(tokens.clientA, etaTopic, [])).joined,
    'CHANNEL_ERROR',
  );
  assert.equal((await rpc('get_client_booking', tokens.clientB)).status, 404);

  console.log(
    'PASS private status signals, owner-only ETA, client publish denial and no replay',
  );
  console.log(
    'PASS revocation metadata, arrival without consent and authoritative booking refresh',
  );
} finally {
  for (const connection of connections) {
    await connection.removeAllChannels();
    connection.realtime.disconnect();
  }
}
