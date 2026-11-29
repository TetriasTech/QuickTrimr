import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

import Stripe from 'stripe';

import { apiJson, makeUsers } from '../db/api-test-helpers.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';

const workdir = process.argv[2];
assert.match(workdir ?? '', /^\/private\/tmp\/quicktrimr-payout-[A-Za-z0-9]+$/);
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_payout_test"$/m,
);
const status = spawnSync(
  'node_modules/.bin/supabase',
  ['status', '--workdir', workdir, '-o', 'json'],
  { encoding: 'utf8' },
);
assert.equal(status.status, 0, 'Disposable payout stack is unavailable.');
const stack = JSON.parse(status.stdout);
assert.equal(stack.API_URL, 'http://127.0.0.1:56321');

const key = process.env.STRIPE_SECRET_KEY ?? '';
const platformId = process.env.STRIPE_CONNECT_SANDBOX_ACCOUNT_ID ?? '';
// P0-T18's explicitly verified sandbox fixture.
const connectedId = 'acct_1UQZXTJHIzBQ6oGf';
assert.match(key, /^(?:sk|rk)_test_[A-Za-z0-9]+$/);
assert.match(platformId, /^acct_[A-Za-z0-9]+$/);
const stripe = new Stripe(key, { maxNetworkRetries: 0, telemetry: false });
async function provider(action) {
  try {
    return await action();
  } catch {
    throw new Error('Stripe test provider request failed. Details suppressed.');
  }
}
assert.equal(
  (await provider(() => stripe.accounts.retrieveCurrent())).id,
  platformId,
);
const connected = await provider(() =>
  stripe.v2.core.accounts.retrieve(connectedId),
);
assert.equal(connected.livemode, false);
assert.equal(connected.id, connectedId);
assert.notEqual(connected.id, platformId);

function sql(statement) {
  const result = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      'supabase_db_quicktrimr_payout_test',
      'psql',
      '-XqAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'postgres',
      '-d',
      'postgres',
    ],
    { encoding: 'utf8', input: statement },
  );
  if (result.status !== 0) {
    const safe = result.stderr
      .split('\n')[0]
      .replaceAll(/eyJ[\w.-]+/g, '[redacted]');
    throw new Error('Disposable database verification failed. ' + safe);
  }
  return result.stdout.trim();
}
const post = (path, token, body) =>
  apiJson(stack, path, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });
const rpc = (name, token, body) => post('/rest/v1/rpc/' + name, token, body);
const sweep = (token, body = {}) =>
  post('/functions/v1/process-payout-batch/sweep', token, body);
const pass = (message) => console.log('PASS ' + message);

assert.equal(
  sql('select count(*) from private.payout_worker_runs'),
  '0',
  'Verifier requires a fresh disposable worker.',
);
const { users, tokens } = await makeUsers(stack, {
  additional: ['admin'],
  adversarialMetadata: true,
});
const { barberA: barber, barberB: blocked, clientA: client, admin } = users;
sql(`
  insert into public.profiles(id,role,verification_status) values
    (${q(barber)},'barber','verified'),(${q(blocked)},'barber','not_started'),
    (${q(client)},'client','not_started'),(${q(admin)},'admin','verified');
  insert into public.barber_profiles(id) values(${q(barber)}),(${q(blocked)});
  insert into public.client_profiles(id) values(${q(client)});
  insert into private.stripe_connect_accounts(barber_id,platform_account_id,stripe_account_id,
    account_status,charges_enabled,payouts_enabled,checked_at)
    values(${q(barber)},${q(platformId)},${q(connectedId)},'verified',true,true,clock_timestamp());
`);
for (const user of [
  tokens.clientA,
  tokens.barberA,
  tokens.barberB,
  tokens.admin,
]) {
  assert.equal((await sweep(user)).status, 403);
  assert.equal(
    (
      await rpc('claim_payout_work', user, {
        p_batch_id: null,
        p_execute: true,
      })
    ).status,
    403,
  );
  for (const table of [
    'payout_worker',
    'payout_worker_runs',
    'payout_processing',
    'payout_costs',
    'payout_notice_events',
  ]) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const result = await apiJson(stack, '/rest/v1/' + table, user, {
        method,
        headers: { 'accept-profile': 'private', 'content-profile': 'private' },
        ...(['POST', 'PATCH'].includes(method) && { body: '{}' }),
      });
      assert.equal(result.status, 406);
      assert.equal(result.body.code, 'PGRST106');
    }
  }
}
assert.equal((await sweep(null)).status, 401);
const input = await sweep(stack.SERVICE_ROLE_KEY, {
  amountCents: 999,
  workerTime: '2020-01-01',
});
assert.deepEqual(input, {
  status: 422,
  body: {
    error: 'validation_failed',
    fields: { _request: 'Unexpected fields.' },
  },
});
assert.equal(
  (await rpc('get_payout_status', tokens.barberA, { p_barber_id: blocked }))
    .status,
  403,
);
assert.equal((await rpc('get_payout_status', tokens.admin, {})).status, 403);
assert.equal(
  (await rpc('admin_dashboard_session', tokens.admin, { p_operation: 'open' }))
    .body.status,
  'active',
);
pass(
  'Worker authorization, field validation, cross-barber denial and admin session requirements verified on running API.',
);

function earning(owner) {
  const request = randomUUID(),
    booking = randomUUID(),
    id = randomUUID();
  sql(`
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status)
      values(${q(request)},${q(client)},${q(owner)},'available_now','accepted');
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,
      service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(booking)},${q(request)},${q(client)},${q(owner)},'available_now','completed',1,20,1,0,1);
    insert into public.barber_earnings(id,booking_id,barber_id,status,gross_cents,commission_cents,barber_net_cents,available_at)
      values(${q(id)},${q(booking)},${q(owner)},'available',1,0,1,'2026-11-22T22:59:59.999Z');
  `);
  return id;
}
const payable = earning(barber);
const held = earning(blocked);
const state = (id) =>
  sql(`select status from public.barber_earnings where id=${q(id)}`);
sql(`
  select private.register_payout_run('2026-11-23');
  select vault.create_secret(${q(stack.SERVICE_ROLE_KEY)},'payout_worker_jwt');
`);
sql(readFileSync('supabase/operations/payout-worker.sql', 'utf8'));
async function until(description, check, timeout) {
  const end = performance.now() + timeout;
  do {
    if (await check()) return;
    await delay(1500);
  } while (performance.now() < end);
  throw new Error(description + ' timed out.');
}
const findItem = () =>
  sql(
    `select l.item_id from private.stripe_payout_earning_links l where l.earning_id=${q(payable)}`,
  );
await until(
  'Scheduled payout run',
  () =>
    sql(
      "select count(*) from cron.job_run_details r join cron.job j on j.jobid=r.jobid where j.jobname='quicktrimr.payout_worker' and r.status='succeeded'",
    ) !== '0' &&
    findItem() &&
    sql(
      `select count(*) from private.stripe_payout_attempts
        where item_id=${q(findItem())} and stripe_transfer_id is not null`,
    ) === '1',
  85_000,
);
assert.equal(
  sql(
    "select to_char(scheduled_cutoff at time zone 'UTC','YYYY-MM-DD HH24:MI') from private.payout_queue_runs where week_start='2026-11-23'",
  ),
  '2026-11-22 23:00',
);
const item = findItem();
assert.match(item, /^[0-9a-f-]{36}$/);
assert.equal(state(held), 'available');
assert.equal(
  sql(
    `select count(*) from private.payout_notice_events where barber_id=${q(blocked)} and notify_admin`,
  ),
  '1',
);
assert.equal(
  sql(
    `select count(*) from private.stripe_payout_attempts where item_id=${q(item)} and stripe_transfer_id is not null`,
  ),
  '1',
);
assert.equal(state(payable), 'queued_for_payout');
pass(
  'Actual pg_cron dispatch recovered the persisted cutoff, recorded one Stripe funding transfer, and left earnings queued. The unqueued hold emitted an action-required event.',
);

const batchId = sql(
  `select batch_id from public.payout_batch_items where id=${q(item)}`,
);
const processBatch = () =>
  post('/functions/v1/process-payout-batch', stack.SERVICE_ROLE_KEY, {
    batchId,
  });
for (let round = 0; round < 2; round++) {
  const checks = await Promise.all(Array.from({ length: 8 }, processBatch));
  assert.ok(
    checks.every((value) => value.status === 200),
    'Parallel batch call failed.',
  );
}
const bank = () =>
  sql(`select stripe_payout_id from private.stripe_payout_attempts
  where item_id=${q(item)} and stripe_payout_id is not null`);
assert.match(
  bank(),
  /^po_[A-Za-z0-9]+$/,
  'Stripe did not record a standard bank payout.',
);
await until(
  'Bank payout confirmation',
  () => state(payable) === 'paid_out',
  240_000,
);
const transfers = await provider(() =>
  stripe.transfers.list({ transfer_group: item, destination: connectedId }),
);
assert.equal(transfers.has_more, false);
assert.equal(transfers.data.length, 1);
const payouts = await provider(() =>
  stripe.payouts.list({ limit: 100 }, { stripeAccount: connectedId }),
);
const matching = payouts.data.filter(
  (p) => p.metadata?.quicktrimr_payout_item === item,
);
assert.equal(matching.length, 1);
assert.equal(matching[0].status, 'paid');
assert.equal(matching[0].id, bank());
assert.equal(matching[0].amount, 1);
assert.equal(matching[0].method, 'standard');
assert.deepEqual((await processBatch()).body, {
  batchId,
  status: 'paid',
  paidItemCount: 1,
  failedItemCount: 0,
  queuedItemCount: 0,
});
const own = await rpc('get_payout_status', tokens.barberA, {});
const other = await rpc('get_payout_status', tokens.barberB, {});
const ops = await rpc('get_payout_status', tokens.admin, {});
assert.equal(own.body.items.length, 1);
assert.equal(own.body.items[0].status, 'paid');
assert.equal(Object.hasOwn(own.body.items[0], 'attempts'), false);
assert.equal(other.body.items.length, 0);
assert.equal(other.body.holds.length, 1);
assert.equal(ops.body.items[0].attempts.length, 2);
assert.equal(
  sql(
    `select count(*) from private.payout_notice_events where item_id=${q(item)} and kind='paid'`,
  ),
  '1',
);
pass(
  'Two eight-way runs and a paid replay retained exactly one sandbox transfer, one confirmed standard bank payout and one paid notification. Own-barber and admin results differed only by authorized scope.',
);
