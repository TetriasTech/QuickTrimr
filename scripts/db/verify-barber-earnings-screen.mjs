import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { barberEarningsPageSchema } from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody, makeUsers } from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const workdir = process.argv[2];
assert.match(
  workdir ?? '',
  /^\/private\/tmp\/quicktrimr-earnings-[A-Za-z0-9]+$/,
);
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_earnings_test"$/m,
);
const local = spawnSync(
  'node_modules/.bin/supabase',
  ['status', '--workdir', workdir, '-o', 'json'],
  { encoding: 'utf8' },
);
assert.equal(local.status, 0, 'Start the disposable earnings stack first.');
const stack = JSON.parse(local.stdout);
assert.equal(stack.API_URL, 'http://127.0.0.1:57321');

function sql(statement) {
  const result = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      'supabase_db_quicktrimr_earnings_test',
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
  assert.equal(result.status, 0, result.stderr.split('\n')[0]);
  return result.stdout.trim();
}

const { users, tokens } = await makeUsers(stack, {
  additional: ['admin'],
  adversarialMetadata: true,
});
const client = q(users.clientA);
const barber = q(users.barberA);
const other = q(users.barberB);
const payoutItem = randomUUID();
const batch = randomUUID();
const bankPayout = 'po_Earnings' + randomUUID().replaceAll('-', '');
const bankAccount = 'acct_Earnings' + randomUUID().replaceAll('-', '');
const platform = 'acct_EarningsFixturePlatform';
const week = sql(`select candidate::date
  from generate_series(timestamp '2026-11-23', timestamp '2025-11-24', interval '-1 week') weeks(candidate)
  where not exists(select from private.payout_queue_runs where week_start=candidate::date)
  order by candidate desc limit 1`);
assert.match(week, /^\d{4}-\d{2}-\d{2}$/);
const statuses = [
  'queued_for_payout',
  'available',
  'pending',
  'paid_out',
  'reversed',
];
const amounts = {
  gross: 4503,
  commission: 900,
  net: 3603,
  inconvenience: 1125,
};
const earnedAt = '2026-11-27T04:12:00Z';
const entries = [];
const cancellations = [];
function earning(owner, status, inconvenience = false) {
  const id = randomUUID(),
    booking = randomUUID(),
    request = randomUUID();
  const commission = inconvenience ? 0 : amounts.commission;
  const net = inconvenience ? amounts.inconvenience : amounts.net;
  if (inconvenience) {
    const payment = randomUUID();
    cancellations.push(`
      insert into public.payments(id,booking_id,booking_request_id,status,gross_cents,refunded_cents,commission_cents,barber_net_cents)
        values(${q(payment)},${q(booking)},${q(request)},'partially_refunded',${amounts.gross},${amounts.gross - net},${amounts.commission},${amounts.net});
      insert into private.booking_cancellations
        (booking_id,payment_id,actor_id,confirmed_at,rule_applied,refund_cents,inconvenience_cents,status)
        values(${q(booking)},${q(payment)},${client},now(),'RULE-CANCEL-03',${amounts.gross - net},${net},'succeeded');
    `);
  }
  entries.push(`
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status)
      values(${q(request)},${client},${owner},'scheduled','accepted');
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,
      service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(booking)},${q(request)},${client},${owner},'scheduled',${q(inconvenience ? 'cancelled' : 'completed')},
        ${amounts.gross},20,${amounts.gross},${amounts.commission},${amounts.net});
    insert into public.barber_earnings(id,booking_id,barber_id,status,gross_cents,commission_cents,barber_net_cents,created_at)
      values(${q(id)},${q(booking)},${owner},${q(status)},${amounts.gross},${commission},${net},${q(earnedAt)});
  `);
  return {
    id,
    bookingId: booking,
    status,
    grossCents: amounts.gross,
    commissionCents: commission,
    barberNetCents: net,
    inconvenience,
  };
}

const ownEntries = Array.from({ length: 23 }, (_, i) =>
  earning(barber, statuses[i % statuses.length], i === 1),
);
const foreign = earning(other, 'available');
sql(`begin;
  insert into public.profiles(id,role,verification_status,onboarding_completed_at) values
    (${client},'client','not_started',now()),(${barber},'barber','verified',now()),
    (${other},'barber','verified',now()),(${q(users.admin)},'admin','verified',now());
  insert into public.client_profiles(id) values(${client});
  insert into public.barber_profiles(id) values(${barber}),(${other});
  ${entries.join('\n')} ${cancellations.join('\n')}
  insert into private.stripe_connect_accounts(barber_id,platform_account_id,stripe_account_id,
    account_status,charges_enabled,payouts_enabled,checked_at)
    values(${barber},${q(platform)},${q(bankAccount)},'verified',true,true,now());
  insert into public.payout_batches(id,status) values(${q(batch)},'processing');
  insert into public.payout_batch_items(id,batch_id,barber_id,status,barber_net_cents)
    values(${q(payoutItem)},${q(batch)},${barber},'processing',${amounts.net});
  select private.register_payout_run(${q(week)});
  update private.payout_queue_runs set batch_id=${q(batch)},queued_at=now(),item_count=1,total_cents=${amounts.net}
    where week_start=${q(week)};
  insert into private.payout_account_holds(barber_id,week_start,balance_cents,reason,next_action,opened_at)
    values(${barber},${q(week)},${amounts.inconvenience},'Bank details need attention.','Review your Stripe account.',now());
  insert into private.stripe_payout_earning_links(earning_id,item_id) values(${q(ownEntries[0].id)},${q(payoutItem)});
  insert into private.stripe_payout_attempts(item_id,operation,stripe_transfer_id)
    values(${q(payoutItem)},'transfer',${q('tr_Earnings' + randomUUID().replaceAll('-', ''))});
  insert into private.stripe_payout_mappings(stripe_payout_id,stripe_account_id,item_id)
    values(${q(bankPayout)},${q(bankAccount)},${q(payoutItem)});
  insert into private.payout_costs(item_id,stripe_account_id,transaction_id,fee_cents)
    values(${q(payoutItem)},${q(bankAccount)},${q('txn_Earnings' + randomUUID().replaceAll('-', ''))},77);
  insert into private.payout_processing(item_id,account_id,lease,estimated_arrival)
    values(${q(payoutItem)},${q(bankAccount)},gen_random_uuid(),'2026-11-25T01:00:00Z');
  commit;
`);
const endpoint = '/rest/v1/rpc/get_barber_earnings';
const get = (token, params = {}) =>
  apiJson(stack, endpoint, token, {
    method: 'POST',
    body: JSON.stringify(params),
  });
async function ownPage(params) {
  const result = await get(tokens.barberA, params);
  assert.equal(result.status, 200, result.body?.code ?? 'Own earnings read');
  return barberEarningsPageSchema.parse(result.body);
}
const otherPage = await get(tokens.barberB);
assert.equal(otherPage.status, 200);
assertRawBody(
  otherPage.body.earnings.map(({ id }) => id),
  [foreign.id],
  'Other barber own rows',
);
assert.deepEqual(otherPage.body.summary.payout.items, []);
assert.deepEqual(otherPage.body.summary.payout.holds, []);
for (const [token, expected] of [
  [null, 401],
  [tokens.admin, 403],
  [tokens.clientA, 403],
  [stack.SERVICE_ROLE_KEY, 403],
]) {
  const denied = await get(token);
  assert.equal(denied.status, expected);
  assert.equal(Object.hasOwn(denied.body, 'earnings'), false);
}
assert.equal(
  (await get(tokens.barberB, { p_barber_id: users.barberA })).status,
  404,
);
const invalid = await get(tokens.barberA, { p_before_created_at: earnedAt });
assert.equal(invalid.status, 422);
assert.equal(invalid.body.message, 'invalid_earnings_cursor');
const empty = await get(tokens.barberB, {
  p_before_created_at: '2026-11-26T00:00:00Z',
  p_before_id: foreign.id,
});
assertRawBody(
  empty.body,
  { summary: null, earnings: [], nextCursor: null },
  'Exhausted history',
);
console.log(
  'PASS Own-barber API denied forged roles, other roles and target IDs. Another barber saw only their own earnings.',
);

const first = await ownPage();
assert.equal(first.earnings.length, 20);
assert.ok(first.nextCursor);
assert.equal(first.summary.payout.timezone, 'Australia/Sydney');
assert.equal(first.summary.payout.items[0].status, 'processing');
assert.equal(first.summary.payout.items[0].amountCents, amounts.net);
assert.equal(first.summary.payout.holds[0].balanceCents, amounts.inconvenience);
assert.ok(first.summary.payout.items[0].estimatedArrival);
const adminRpc = (name, params) =>
  apiJson(stack, '/rest/v1/rpc/' + name, tokens.admin, {
    method: 'POST',
    body: JSON.stringify(params),
  });
assert.equal(
  (await adminRpc('get_payout_status', { p_barber_id: users.barberA })).status,
  403,
);
assert.equal(
  (await adminRpc('admin_dashboard_session', { p_operation: 'open' })).body
    .status,
  'active',
);
const adminPayout = await adminRpc('get_payout_status', {
  p_barber_id: users.barberA,
});
assert.equal(adminPayout.status, 200);
assert.equal(adminPayout.body.items[0].attempts[0].operation, 'transfer');
console.log(
  'PASS Existing payout projection still requires an active admin session and limits provider attempt details to that admin.',
);
const second = await ownPage({
  p_before_created_at: first.nextCursor.createdAt,
  p_before_id: first.nextCursor.id,
});
assert.equal(second.earnings.length, 3);
assert.equal(second.summary, null);
assert.equal(second.nextCursor, null);
assertRawBody(
  [...first.earnings, ...second.earnings].map(
    ({ createdAt, ...entry }) => entry,
  ),
  [...ownEntries].sort((a, b) => b.id.localeCompare(a.id)),
  'Whole ledger from paged read, narrow fields and stable equal-date order',
);
const totals = Object.fromEntries(
  statuses
    .filter((status) => status !== 'reversed')
    .map((status) => [
      status,
      ownEntries
        .filter((entry) => entry.status === status)
        .reduce((sum, entry) => sum + entry.barberNetCents, 0),
    ]),
);
assertRawBody(
  first.summary.totals,
  totals,
  'All-time totals including the second page',
);
console.log(
  'PASS Stable 20 + 3 history pages, all statuses, exact all-time cents, cancellation entitlement and separate payout fee.',
);

function applyBankStatus(status) {
  sql(`do $$ declare event private.stripe_financial_events; begin
    event.account_id:=${q(bankAccount)}; event.object_id:=${q(bankPayout)};
    if private.apply_stripe_bank_payout(event,
      jsonb_build_object('status',${q(status)},'amountCents',${amounts.net},'platformId',${q(platform)}))<>'applied'
    then raise exception 'Payout projection fixture failed'; end if;
  end $$;`);
}
applyBankStatus('paid');
const paid = await ownPage();
assert.equal(paid.summary.payout.items[0].status, 'paid');
assert.equal(paid.summary.totals.paid_out, totals.paid_out + amounts.net);
assert.equal(
  paid.summary.totals.queued_for_payout,
  totals.queued_for_payout - amounts.net,
);
applyBankStatus('failed');
const failed = await ownPage();
assert.equal(failed.summary.payout.items[0].status, 'failed');
assertRawBody(
  failed.summary.totals,
  totals,
  'Late failure restored the queued amount and preserved the other paid earnings',
);
assert.equal(
  sql(`select count(*) from public.audit_logs where entity_id=${q(payoutItem)}
  and action='payout.stripe_bank_reconciled'`),
  '2',
);
console.log(
  'PASS Transfer-only payout stayed queued. Bank confirmation moved one earning to paid out, and a late failure restored the queued entitlement with both audit entries.',
);

// Optional simulator login, supplied privately and scoped to this fixture.
const qaPassword = process.env.QUICKTRIMR_EARNINGS_QA_PASSWORD;
if (qaPassword) {
  const result = await apiJson(
    stack,
    '/auth/v1/admin/users/' + users.barberA,
    stack.SERVICE_ROLE_KEY,
    {
      method: 'PUT',
      body: JSON.stringify({
        email: 'earnings-qa@example.invalid',
        password: qaPassword,
        email_confirm: true,
      }),
    },
  );
  assert.equal(
    result.status,
    200,
    'Could not prepare the disposable simulator login.',
  );
  console.log('PASS Disposable simulator login prepared.');
}
