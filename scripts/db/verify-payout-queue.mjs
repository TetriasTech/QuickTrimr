import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { apiJson, assertRawBody, makeUsers } from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const directory = process.argv[2];
assert.match(
  directory ?? '',
  /^\/private\/tmp\/quicktrimr-payout-[A-Za-z0-9]+$/,
);
assert.match(
  readFileSync(directory + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_payout_test"$/m,
);
const status = spawnSync(
  'node_modules/.bin/supabase',
  ['status', '--workdir', directory, '--output', 'json'],
  { encoding: 'utf8' },
);
assert.equal(status.status, 0, 'Disposable Supabase stack is unavailable.');
const stack = JSON.parse(status.stdout);
assert.equal(stack.API_URL, 'http://127.0.0.1:56321');
const pass = (message) => console.log('PASS ' + message);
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
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}
const post = (path, token, body) =>
  apiJson(stack, path, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });
const queue = (body = {}, token = stack.SERVICE_ROLE_KEY) =>
  post('/functions/v1/queue-payout-batch', token, body);
const first = '2026-10-05';
const second = '2026-10-12';
const cutoff = '2026-10-04T23:00:00.000Z';
const before = '2026-10-04T22:59:59.999Z';
const after = '2026-10-04T23:00:00.001Z';

assert.equal(
  sql('select count(*) from private.payout_queue_runs'),
  '0',
  'Use a fresh disposable stack for every verification.',
);
assertRawBody(
  await queue(),
  { status: 409, body: { error: 'payout_not_due' } },
  'no due period',
);
const initialBatches = sql('select count(*) from public.payout_batches');
assert.equal(
  sql("select private.register_payout_run('2026-09-28')"),
  '2026-09-28 00:00:00+00',
);
assert.equal(
  sql(`select private.payout_cutoff('2027-04-05', value)
    from private.platform_config where key='payout_schedule'`),
  '2027-04-05 00:00:00+00',
);
assert.equal(
  sql("select private.register_payout_run('2100-01-04')"),
  '2100-01-03 23:00:00+00',
);
const empty = { batchId: null, itemCount: 0, totalCents: 0 };
assertRawBody(await queue(), { status: 200, body: empty }, 'empty run');
assertRawBody(await queue(), { status: 200, body: empty }, 'empty replay');
assert.equal(
  sql(
    'select count(*) from private.payout_queue_runs where queued_at is not null',
  ),
  '1',
);
assert.equal(
  sql(
    "select count(*) from private.payout_queue_runs where week_start > '2026-09-28' and queued_at is not null",
  ),
  '0',
);
assert.equal(sql('select count(*) from public.payout_batches'), initialBatches);
assert.equal(
  (await post('/functions/v1/queue-payout-batch', null, {})).status,
  401,
  'missing JWT',
);
const { users, tokens } = await makeUsers(stack, {
  additional: ['pennyBarber', 'unlinkedBarber', 'admin'],
  adversarialMetadata: true,
});
sql(`insert into public.profiles(id,role,verification_status)
  values(${q(users.admin)},'admin','verified')`);
for (const token of [
  tokens.clientA,
  tokens.barberA,
  tokens.barberB,
  tokens.admin,
]) {
  assertRawBody(
    await queue({}, token),
    { status: 403, body: { error: 'forbidden' } },
    'user denial',
  );
  const direct = await post('/rest/v1/rpc/queue_payout_batch', token, {
    p_execute: true,
  });
  assert.equal(direct.status, 403, 'Direct RPC denied');
  assert.equal(direct.body.code, '42501');
  for (const [method, body] of [
    ['GET'],
    ['POST', {}],
    ['PATCH', {}],
    ['DELETE'],
  ]) {
    for (const table of [
      'payout_queue_runs',
      'payout_account_holds',
      'stripe_payout_attempts',
    ]) {
      const response = await apiJson(stack, '/rest/v1/' + table, token, {
        method,
        ...(body && { body: JSON.stringify(body) }),
        headers: { 'accept-profile': 'private', 'content-profile': 'private' },
      });
      assert.equal(response.status, 406);
      assert.equal(response.body.code, 'PGRST106');
    }
  }
}
const invalid = await queue({ nextRun: '2100-01-01', amountCents: 500 });
assert.equal(invalid.status, 422);
assert.equal(invalid.body.error, 'validation_failed');
assert.deepEqual(Object.keys(invalid.body.fields), ['_request']);
assert.equal(
  sql(`
  select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='private' and c.relname in ('payout_queue_runs','payout_account_holds','stripe_payout_attempts')
    and c.relrowsecurity and not has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE')
`),
  '3',
);
pass(
  'Protected Edge Function and RPC deny user roles; private tables deny cross-user reads and every write verb.',
);
pass(
  'Sydney cut-off shifts across both DST changes; an empty receipt replays and future runs stay untouched.',
);

const {
  clientA: client,
  barberA: ready,
  barberB: blocked,
  pennyBarber: penny,
  unlinkedBarber: unlinked,
} = users;
const address = randomUUID();
const session = randomUUID();
const point = "'SRID=4326;POINT(151.2 -33.8)'::extensions.geography";
const fixtureId = () => randomUUID().replaceAll('-', '');
const readyState =
  "account_status='verified', charges_enabled=true, payouts_enabled=true, checked_at=clock_timestamp()";
sql(`
  insert into public.profiles(id,role,verification_status) values
    (${q(client)},'client','not_started'),(${q(ready)},'barber','verified'),
    (${q(blocked)},'barber','requires_review'),(${q(penny)},'barber','verified'),(${q(unlinked)},'barber','not_started');
  insert into public.client_profiles(id) values(${q(client)});
  insert into public.client_addresses(id,client_id,location) values(${q(address)},${q(client)},${point});
  insert into public.barber_profiles(id) values (${q(ready)}),(${q(blocked)}),(${q(penny)}),(${q(unlinked)});
  insert into public.available_now_sessions(id,barber_id,location,status)
    values (${q(session)},${q(ready)},${point},'expired');
  insert into private.stripe_connect_accounts(barber_id,platform_account_id,stripe_account_id,
    account_status,charges_enabled,payouts_enabled,checked_at) values
    (${q(ready)},'acct_TestPlatform','acct_TestReady','verified',true,true,clock_timestamp()),
    (${q(penny)},'acct_TestPlatform','acct_TestPenny','verified',true,true,clock_timestamp()),
    (${q(blocked)},'acct_TestPlatform','acct_TestRestricted','requires_review',true,false,clock_timestamp());
`);

function earning({
  barber = ready,
  availableAt = before,
  net = 3600,
  status: bookingStatus = 'completed',
  disputed = false,
  review = false,
  cancel = null,
} = {}) {
  const id = randomUUID(),
    request = randomUUID(),
    payment = randomUUID();
  const intent = 'pi_' + fixtureId(),
    charge = 'ch_' + fixtureId(),
    refund = 're_' + fixtureId(),
    transaction = 'txn_' + fixtureId();
  const gross = net === 3600 ? 4500 : 1;
  const commission = gross - net;
  const cancellationAmount = cancel === 'full' ? gross : 2250;
  const statement = `
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,available_now_session_id)
      values(${q(request)},${q(client)},${q(barber)},'available_now','accepted',${q(cancel ? session : null)});
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,
      service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(id)},${q(request)},${q(client)},${q(barber)},'available_now',
        ${q(cancel ? 'paid_confirmed' : bookingStatus)},${gross},20,${gross},${commission},${net});
    insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,refunded_cents,
      commission_cents,barber_net_cents,stripe_payment_intent_id,stripe_charge_id,stripe_balance_transaction_id,processing_fee_cents)
      values(${q(payment)},${q(request)},${q(id)},'captured',${gross},0,${commission},${net},
        ${q(intent)},${q(charge)},${q(transaction)},107);
    insert into private.payment_capture_events(payment_id,booking_id,outcome)
      values(${q(payment)},${q(id)},'captured');`;
  sql(statement);
  if (cancel) {
    sql(`
      insert into private.booking_request_snapshots(
        request_id,service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents,
        cancellation_refund_pct,cancellation_inconvenience_pct,late_cancel_window_hours,client_address_id,
        address_snapshot,address_location,client_snapshot,barber_snapshot,service_snapshot,created_at
      ) values (${q(request)},4500,20,4500,900,3600,50,50,12,${q(address)},
        '{}',${point},'{}','{}','{}',clock_timestamp());
      set request.jwt.claim.role = 'service_role';
      select public.record_booking_cancellation(${q(id)},${q(cancel === 'full' ? barber : client)},
        clock_timestamp(),${q(cancel === 'full' ? 'RULE-CANCEL-04' : 'RULE-CANCEL-03')},
        ${cancellationAmount},${gross - cancellationAmount});
      select public.record_booking_cancellation_refund(${q(id)},${q(intent)},${q(charge)},${q(refund)},
        ${q(cancel === 'full' || cancel === 'partial' ? 'succeeded' : cancel)},${cancellationAmount});
      update public.barber_earnings set available_at=${q(availableAt)}
        where booking_id=${q(id)} and status='available';
    `);
  } else {
    // Synthetic availability instants exercise the real production cutoff.
    sql(`update public.barber_earnings set status='available', available_at=${q(availableAt)}
      where booking_id=${q(id)};`);
  }
  if (disputed)
    sql(
      `insert into public.disputes(booking_id,status) values(${q(id)},'open');`,
    );
  if (review)
    sql(`
    select private.record_stripe_payment_review(${q(payment)},'bank_dispute',
      ${q('du_' + fixtureId())},100,'needs_response');
  `);
  return id;
}

const service = earning();
const at = earning({ availableAt: cutoff });
const late = earning({ availableAt: after });
const zero = earning({ net: 0 });
const one = earning({ barber: penny, net: 1 });
const bank = earning({ barber: blocked });
const noAccount = earning({ barber: unlinked });
const dispute = earning({ disputed: true });
const financialReview = earning({ review: true });
const adminResolution = earning({ status: 'admin_resolved' });
const partial = earning({ cancel: 'partial' });
const full = earning({ cancel: 'full' });
const pending = earning({ cancel: 'pending' });
const failed = earning({ cancel: 'failed' });

assert.equal(
  sql(`select private.register_payout_run(${q(first)})`),
  '2026-10-04 23:00:00+00',
);
sql(
  "update private.platform_config set value='10' where key='payout_min_cents';",
);
assert.equal(
  sql(`select private.register_payout_run(${q(first)})`),
  '2026-10-04 23:00:00+00',
);
sql(`begin; select private.queue_payout_run(${q(first)}); rollback;`);
assert.equal(sql('select count(*) from public.payout_batches'), initialBatches);
assert.equal(
  sql('select count(*) from private.stripe_payout_earning_links'),
  '0',
);
assert.equal(sql('select count(*) from private.payout_account_holds'), '0');
assert.equal(
  sql(
    `select status from public.barber_earnings where booking_id=${q(service)}`,
  ),
  'available',
);
pass(
  'Rolling back a completed queue transaction removed its batch, links and holds and kept earnings available.',
);
const race = await Promise.all(Array.from({ length: 8 }, () => queue()));
assert.ok(
  race.every(({ status: code }) => code === 200),
  'All eight calls should return receipts.',
);
const { batchId } = race[0].body;
assert.match(batchId, /^[a-f0-9-]{36}$/);
assert.equal(race.filter(({ body }) => body.idempotent === false).length, 1);
for (const { body } of race) {
  assertRawBody(
    body,
    {
      batchId,
      idempotent: body.idempotent,
      itemCount: 2,
      status: 'queued',
      scheduledCutoff: '2026-10-04T23:00:00+00:00',
      totalCents: 9451,
    },
    'batch receipt',
  );
}
assert.equal(
  sql(`select minimum_cents||':'||item_count||':'||total_cents from private.payout_queue_runs
  where week_start=${q(first)}`),
  '1:2:9451',
);

const earningStatus = (id) =>
  sql(`select status from public.barber_earnings where booking_id=${q(id)}`);
for (const id of [service, one, adminResolution, partial])
  assert.equal(earningStatus(id), 'queued_for_payout');
for (const id of [at, late, zero, bank, noAccount, dispute, financialReview])
  assert.equal(earningStatus(id), 'available');
assert.equal(earningStatus(full), 'reversed');
assert.equal(earningStatus(pending), 'pending');
assert.equal(earningStatus(failed), 'pending');
assert.equal(
  sql(`select status from public.bookings where id=${q(partial)}`),
  'cancelled',
);
assert.equal(
  sql(`select count(*) from private.stripe_payout_earning_links`),
  '4',
);
assert.equal(
  sql(
    `select sum(barber_net_cents) from public.payout_batch_items where batch_id=${q(batchId)}`,
  ),
  '9451',
);
assert.equal(
  sql(
    `select count(*) from public.audit_logs where action='payout_batch.queued' and entity_id=${q(batchId)}`,
  ),
  '1',
);
assert.equal(
  sql(`select count(*) from public.audit_logs where action='payout_item.queued'
  and entity_id in (select id from public.payout_batch_items where batch_id=${q(batchId)})`),
  '2',
);
assert.equal(
  sql(
    `select count(*) from public.audit_logs where action='earning.queued_for_payout'`,
  ),
  '4',
);
assert.equal(
  sql(`select count(*) from private.payout_account_holds where resolved_at is null
  and balance_cents=3600 and reason<>'' and next_action<>''`),
  '2',
);
assert.equal(sql('select count(*) from private.stripe_payout_attempts'), '0');
pass(
  'Eight parallel calls produced one immutable weekly receipt and atomic earning links, per-barber cents and audit records.',
);
pass(
  'A delayed run kept the original cutoff/config; one millisecond before qualified, equality and after waited, and one cent qualified while zero did not.',
);
pass(
  'Disputes and financial review excluded; the real cancellation adjustment released only the succeeded partial refund entitlement.',
);
pass(
  'Restricted and missing accounts retained available cents with an actionable hold and no Stripe attempt.',
);

const original = sql(
  `select id from public.payout_batch_items where batch_id=${q(batchId)} and barber_id=${q(ready)}`,
);
const bankPayout = 'po_' + fixtureId();
const eventId = 'evt_' + fixtureId();
sql(`
  insert into private.stripe_payout_mappings(stripe_payout_id,stripe_account_id,item_id)
    values(${q(bankPayout)},'acct_TestReady',${q(original)});
  insert into private.stripe_financial_events(event_id,event_type,account_id,object_id)
    values(${q(eventId)},'payout.paid','acct_TestReady',${q(bankPayout)});
`);
function reconcile(status) {
  return sql(`select private.apply_stripe_bank_payout(e,
    jsonb_build_object('status',${q(status)},'amountCents',9450,'platformId','acct_TestPlatform'))
    from private.stripe_financial_events e where e.event_id=${q(eventId)}`);
}
sql(`
  do $$
  declare original_earning uuid; second_item uuid; second_batch uuid;
  begin
    select id into original_earning from public.barber_earnings where booking_id=${q(service)};
    insert into public.payout_batches(status) values('draft') returning id into second_batch;
    insert into public.payout_batch_items(batch_id,barber_id,status,barber_net_cents)
      values(second_batch,${q(unlinked)},'draft',3600) returning id into second_item;
    begin
      insert into private.stripe_payout_earning_links(earning_id,item_id) values(original_earning,second_item);
      raise exception 'duplicate allocation unexpectedly succeeded';
    exception when unique_violation then null;
    end;
    begin
      delete from private.stripe_payout_earning_links where earning_id=original_earning;
      raise exception 'immutable allocation unexpectedly deleted';
    exception when object_not_in_prerequisite_state then null;
    end;
    raise sqlstate 'P7869';
  exception when sqlstate 'P7869' then null;
  end $$;
`);
assert.equal(reconcile('paid'), 'applied');
assert.equal(earningStatus(service), 'paid_out');
assert.equal(reconcile('failed'), 'applied');
assert.equal(earningStatus(service), 'queued_for_payout');

sql(`
  -- A terminal batch and erroneously reset earning still cannot be reallocated.
  update public.payout_batches set status='cancelled' where id=${q(batchId)};
  update public.payout_batch_items set status='cancelled' where id=${q(original)};
  update public.barber_earnings set status='available' where booking_id=${q(service)};
  update private.stripe_connect_accounts set ${readyState} where barber_id=${q(blocked)};
  update public.profiles set verification_status='verified' where id=${q(blocked)};
  update private.platform_config set value='1' where key='payout_min_cents';
  select private.register_payout_run(${q(second)});
`);
const next = await queue();
assert.equal(next.status, 200);
assert.notEqual(next.body.batchId, batchId);
assert.equal(next.body.totalCents, 10800);
for (const id of [at, late, bank])
  assert.equal(earningStatus(id), 'queued_for_payout');
assert.ok(
  sql(
    `select resolved_at is not null from private.payout_account_holds where barber_id=${q(blocked)}`,
  ) === 't',
);
assert.equal(
  sql(`select count(*) from private.stripe_payout_earning_links l join public.barber_earnings e
  on l.earning_id=e.id where e.booking_id=${q(service)} and l.item_id=${q(original)}`),
  '1',
);
assert.equal(
  JSON.parse(sql(`select private.queue_payout_run(${q(first)})`)).batchId,
  batchId,
);
pass(
  'Direct SQL rejected a duplicate earning allocation and deletion; a late bank failure and terminal item kept the original claim.',
);
pass(
  'The next weekly run included both boundary earnings and the corrected bank account, and cleared that account hold.',
);
