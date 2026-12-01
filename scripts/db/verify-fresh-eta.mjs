import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import { freshEtaSchema } from '../../packages/validation/src/index.ts';

import {
  apiJson,
  apiRequest,
  assertRawBody,
  makeUsers,
} from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';
import { localStatus } from './local-api.mjs';
import { queryLocal } from './verify.mjs';

const project = 'quicktrimr_eta_test';
const workdir = process.argv[2];
assert.ok(workdir, 'Pass the disposable ETA test workdir.');
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_eta_test"$/m,
);
const stack = localStatus({ workdir, port: 59321 });
const sql = (statement) => queryLocal(statement, project);
const { users, tokens } = await makeUsers(stack, { adversarialMetadata: true });
const booking = randomUUID();
const request = randomUUID();
const payment = randomUUID();
const address = randomUUID();
const suffix = payment.replaceAll('-', '');
const landmark = "'SRID=4326;POINT(151.2086 -33.8732)'::extensions.geography";
sql(`begin;
  insert into public.profiles(id,role,verification_status) values
    (${q(users.clientA)},'client','not_started'),(${q(users.clientB)},'client','not_started'),
    (${q(users.barberA)},'barber','verified'),(${q(users.barberB)},'barber','verified');
  insert into public.client_profiles(id) values(${q(users.clientA)}),(${q(users.clientB)});
  insert into public.barber_profiles(id,display_name,service_area) values
    (${q(users.barberA)},'Synthetic Barber',${landmark}),(${q(users.barberB)},'Other Synthetic Barber',${landmark});
  insert into public.client_addresses(id,client_id,location) values(${q(address)},${q(users.clientA)},${landmark});
  insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,expires_at)
    values(${q(request)},${q(users.clientA)},${q(users.barberA)},'scheduled','accepted',
      now()+interval '1 hour',now()+interval '1 hour');
  insert into private.booking_request_snapshots(request_id,service_price_cents,commission_pct_snapshot,
    gross_cents,commission_cents,barber_net_cents,cancellation_refund_pct,cancellation_inconvenience_pct,
    late_cancel_window_hours,client_address_id,address_snapshot,address_location,client_snapshot,
    barber_snapshot,service_snapshot,created_at)
    values(${q(request)},4503,20,4503,900,3603,75,25,12,${q(address)},'{}',${landmark},'{}','{}','{}',now());
  insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
    commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
    values(${q(booking)},${q(request)},${q(users.clientA)},${q(users.barberA)},'scheduled','paid_confirmed',4503,20,4503,900,3603);
  insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,
    refunded_cents,stripe_payment_intent_id,authorisation_expires_at,stripe_charge_id,
    stripe_balance_transaction_id,processing_fee_cents)
    values(${q(payment)},${q(request)},${q(booking)},'captured',4503,900,3603,0,
      ${q('pi_Eta' + suffix)},now()+interval '1 day',${q('ch_Eta' + suffix)},${q('txn_Eta' + suffix)},100);
  insert into private.payment_capture_events(payment_id,booking_id,outcome)
    values(${q(payment)},${q(booking)},'captured');
  commit;`);

const update = (action, token = tokens.barberA, extra = {}) =>
  apiJson(stack, '/functions/v1/update-eta', token, {
    method: 'POST',
    body: JSON.stringify({ bookingId: booking, action, ...extra }),
  });
const rpc = (name, input, token = tokens.barberA) =>
  apiJson(stack, '/rest/v1/rpc/' + name, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });
const call = (action) => rpc(action, { p_booking_id: booking });
const unavailable = (sharing) => ({
  bookingId: booking,
  etaMinutes: null,
  etaUpdatedAt: null,
  etaExpiresAt: null,
  sharing,
});
function expectStatus(result, status, label) {
  assert.equal(
    result.status,
    status,
    label +
      ' (' +
      (result.body?.error ?? result.body?.code ?? 'no error') +
      ')',
  );
}

expectStatus(await update('start'), 409, 'pre-departure rejection');
expectStatus(await update('start', tokens.clientA), 403, 'role rejection');
expectStatus(await update('start', tokens.barberB), 404, 'owner rejection');
expectStatus(await update('start', null), 401, 'anonymous rejection');
expectStatus(
  await update('start', tokens.barberA, { lat: -33 }),
  422,
  'unexpected input',
);
assert.notEqual(
  (
    await rpc('booking_eta_step', {
      p_booking_id: booking,
      p_barber_id: users.barberA,
      p_step: 'start',
    })
  ).status,
  200,
);
assert.notEqual(
  (
    await apiJson(
      stack,
      '/rest/v1/booking_eta_control?select=*',
      tokens.barberA,
    )
  ).status,
  200,
);
assert.equal(
  sql(
    "select relrowsecurity from pg_class where oid='private.booking_eta_control'::regclass",
  ),
  't',
);
expectStatus(
  await call('mark_booking_on_the_way'),
  200,
  'departure without location',
);
assertRawBody((await update('prepare')).body, unavailable(false), 'no consent');
console.log(
  'PASS identity, ownership, RLS, pre-departure policy and departure without consent',
);

const requireMobile = createRequire(
  new URL('../../apps/mobile/package.json', import.meta.url),
);
const { createClient } = requireMobile('@supabase/supabase-js');
const sockets = [];
const clientTopic = 'client-booking-eta:' + booking;
let etaEvents = [];
const dueEvents = [];
const unavailableEvents = [];
async function listen(token, topic, handlers) {
  const supabase = createClient(stack.API_URL, stack.ANON_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
  sockets.push(supabase);
  await supabase.realtime.setAuth(token);
  const channel = supabase.channel(topic, { config: { private: true } });
  for (const [event, handler] of Object.entries(handlers))
    channel.on('broadcast', { event }, handler);
  const result = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('Realtime join timeout')),
      10000,
    );
    channel.subscribe((state) => {
      clearTimeout(timer);
      resolve(state);
    });
  });
  return { supabase, channel, result };
}

async function waitUntil(predicate, label, maxMs = 15000) {
  const deadline = Date.now() + maxMs;
  while (!predicate() && Date.now() < deadline) await delay(100);
  assert.ok(predicate(), label);
}

const origin = { lat: -33.8687, lng: 151.206 };
const sample = (samplePermit) =>
  update('sample', tokens.barberA, { ...origin, samplePermit });
async function verifyMonitor() {
  const checks = [];
  const server = createServer(async (request, response) => {
    const parts = [];
    for await (const chunk of request) parts.push(chunk);
    checks.push(JSON.parse(Buffer.concat(parts).toString('utf8')));
    response.writeHead(204).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const observe = async (status, reasons) => {
    await promisify(execFile)(process.execPath, [
      'scripts/booking-eta/monitor.mjs',
      workdir,
      'http://127.0.0.1:' + server.address().port,
      '--once',
    ]);
    assertRawBody(
      checks.at(-1),
      { worker: 'booking-eta', status, reasons },
      'Independent health delivery',
    );
  };
  const jobId = Number(
    sql(
      "select jobid from cron.job where jobname='quicktrimr.booking_eta.due'",
    ),
  );
  assert.ok(Number.isSafeInteger(jobId) && jobId > 0);
  const health = () =>
    JSON.parse(sql('select private.booking_eta_worker_health()'));
  const command = q('select private.signal_booking_eta_due();');
  try {
    await observe('healthy', []);
    sql(`select cron.alter_job(${jobId}, command := 'select 1 / 0');`);
    await waitUntil(
      () => health().lastFailure !== null,
      'Failed scheduled run',
    );
    await observe('alert', ['failed_run']);
    sql(
      `select cron.alter_job(${jobId}, command := ${command}, active := false);`,
    );
    // Shift only synthetic operational timestamps in the disposable project
    // to exercise the real thresholds without waiting two minutes.
    sql(`update cron.job_run_details set end_time=clock_timestamp()-interval '121 seconds'
      where jobid=${jobId} and end_time is not null;
      update private.booking_eta_control set next_attempt_at=clock_timestamp()-interval '61 seconds',
        next_signal_at=clock_timestamp()-interval '61 seconds' where booking_id=${q(booking)};`);
    await observe('alert', ['stale_heartbeat', 'overdue_wakeup']);
    const priorSignals = dueEvents.length;
    sql(`select cron.alter_job(${jobId}, active := true);`);
    await waitUntil(
      () => dueEvents.length === priorSignals + 1,
      'Recovery sends one current signal',
    );
    await observe('healthy', []);
    assert.ok(
      (await update('prepare')).body.samplePermit,
      'Recoverable after stopped cron',
    );
  } finally {
    sql(
      `select cron.alter_job(${jobId}, command := ${command}, active := true);`,
    );
    server.close();
  }
  console.log(
    'PASS independent alert receiver detects real failed cron, stale heartbeat, overdue work and restored scheduling',
  );
}
try {
  assert.equal(
    (
      await listen(tokens.clientB, clientTopic, {
        eta: () => assert.fail('Foreign delivery'),
      })
    ).result,
    'CHANNEL_ERROR',
  );
  const barber = await listen(tokens.barberA, 'barber-booking:' + booking, {
    'eta-due': (event) => dueEvents.push(event),
  });
  assert.equal(barber.result, 'SUBSCRIBED');
  const client = await listen(tokens.clientA, clientTopic, {
    eta: (event) => etaEvents.push(event.payload),
    'eta-unavailable': (event) => unavailableEvents.push(event.payload),
  });
  assert.equal(client.result, 'SUBSCRIBED');

  const start = await update('start');
  expectStatus(start, 200, 'consent');
  assert.ok(start.body.samplePermit);
  assertRawBody(
    (await update('start')).body,
    unavailable(true),
    'only one outstanding permit',
  );
  assertRawBody(
    (await sample(randomUUID())).body,
    unavailable(true),
    'wrong permit',
  );
  const parallel = await Promise.all(
    Array.from({ length: 5 }, () => sample(start.body.samplePermit)),
  );
  for (const response of parallel)
    expectStatus(response, 200, 'parallel sample');
  const fresh = parallel.filter(
    (response) => freshEtaSchema.safeParse(response.body).success,
  );
  assert.equal(
    fresh.length,
    1,
    'Exactly one fresh provider response; if zero, check the development Routes credential and API state.',
  );
  for (const response of parallel.filter((response) => response !== fresh[0]))
    assertRawBody(response.body, unavailable(true), 'parallel denied');
  const eta = freshEtaSchema.parse(fresh[0].body);
  assert.ok(eta.etaMinutes > 0);
  assert.equal(
    sql(`select next_attempt_at between clock_timestamp()+interval '2 min 35 sec'
    and clock_timestamp()+interval '3 min' from private.booking_eta_control where booking_id=${q(booking)}`),
    't',
  );
  await waitUntil(() => etaEvents.length === 1, 'owner ETA delivery');
  assertRawBody(etaEvents[0], eta, 'transient payload fields');
  assertRawBody(
    (await update('prepare')).body,
    unavailable(true),
    'early refresh',
  );
  const response = await apiRequest(
    stack,
    '/functions/v1/update-eta',
    tokens.barberA,
    {
      method: 'POST',
      body: JSON.stringify({ bookingId: booking, action: 'prepare' }),
    },
  );
  assert.equal(response.headers.get('cache-control'), 'no-store');
  await client.supabase.removeChannel(client.channel);
  etaEvents = [];
  const rejoined = await listen(tokens.clientA, clientTopic, {
    eta: (event) => etaEvents.push(event.payload),
    'eta-unavailable': (event) => unavailableEvents.push(event.payload),
  });
  assert.equal(rejoined.result, 'SUBSCRIBED');
  await delay(800);
  assert.equal(etaEvents.length, 0, 'previous ETA cannot replay');
  assert.equal(
    sql(`select count(*) from realtime.messages m
    where m.topic=${q(clientTopic)} and m.event='eta'`),
    '0',
  );
  console.log(
    'PASS real Google result, one concurrent sample, exact response shape, private owner delivery, no replay and no durable ETA message',
  );

  sql(`update private.booking_eta_control set next_attempt_at=clock_timestamp()-interval '1 second',
    next_signal_at=clock_timestamp()-interval '1 second' where booking_id=${q(booking)};`);
  await waitUntil(() => dueEvents.length === 1, 'actual cron due signal');
  assert.equal(dueEvents[0].event, 'eta-due');
  const due = await update('prepare');
  assert.ok(
    due.body.samplePermit,
    'missed signal can be recovered via foreground prepare',
  );
  assertRawBody(
    (await update('pause')).body,
    unavailable(true),
    'pause preserves consent',
  );
  await waitUntil(
    () => unavailableEvents.length > 0,
    'client receives unavailable on pause',
  );
  const revocation = unavailableEvents.at(-1);
  assertRawBody(
    Object.keys(revocation).sort(),
    ['id', 'invalidatedAt'],
    'unavailable envelope contains safe metadata only',
  );
  assert.ok(
    Date.parse(revocation.invalidatedAt) >= Date.parse(eta.etaUpdatedAt),
  );
  assertRawBody(
    (await sample(due.body.samplePermit)).body,
    unavailable(true),
    'paused sample permit invalidated',
  );
  const resumed = await update('prepare');
  assert.ok(resumed.body.samplePermit);
  assertRawBody(
    (await update('stop')).body,
    unavailable(false),
    'stop revokes consent',
  );
  assertRawBody(
    (await update('prepare')).body,
    unavailable(false),
    'no auto consent after stop',
  );
  if (process.argv.includes('--monitor')) {
    await update('start');
    await verifyMonitor();
    await update('stop');
  }

  const beforeDispute = await update('start');
  assert.ok(beforeDispute.body.samplePermit);
  const dispute = randomUUID();
  sql(
    `insert into public.disputes(id,booking_id,status) values(${q(dispute)},${q(booking)},'open');`,
  );
  expectStatus(
    await sample(beforeDispute.body.samplePermit),
    409,
    'disputed sample denial',
  );
  sql(
    `update public.disputes set status='resolved_operational' where id=${q(dispute)};`,
  );
  assertRawBody(
    (await update('prepare')).body,
    unavailable(false),
    'dispute requires new consent',
  );
  const afterStop = await update('start');
  assert.ok(afterStop.body.samplePermit);
  expectStatus(await call('mark_booking_arrived'), 200, 'arrival');
  expectStatus(
    await sample(afterStop.body.samplePermit),
    409,
    'arrived sample denial',
  );
  assert.equal(
    sql(`select (not sharing and permit is null and active_attempt is null and next_signal_at is null)
    from private.booking_eta_control where booking_id=${q(booking)}`),
    't',
  );
  assert.equal(etaEvents.length, 0);
  sql(`update public.bookings set status='cancelled' where id=${q(booking)};`);
  expectStatus(await update('start'), 409, 'cancelled start denial');
  console.log(
    'PASS deployed cron, focus recovery, pause, revocation and arrival',
  );
} finally {
  for (const socket of sockets) {
    await socket.removeAllChannels();
    socket.realtime.disconnect();
  }
}
