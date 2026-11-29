import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { payoutHandler } from '../../supabase/functions/process-payout-batch/handler.ts';
import { makeUsers } from '../db/api-test-helpers.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';

const workdir = process.argv[2];
assert.match(workdir ?? '', /^\/private\/tmp\/quicktrimr-payout-[A-Za-z0-9]+$/);
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_payout_test"$/m,
);
function command(executable, args, input) {
  const result = spawnSync(executable, args, { encoding: 'utf8', input });
  assert.equal(result.status, 0, 'Disposable payout recovery command failed.');
  return result.stdout.trim();
}
const stack = JSON.parse(
  command('node_modules/.bin/supabase', [
    'status',
    '--workdir',
    workdir,
    '-o',
    'json',
  ]),
);
assert.equal(stack.API_URL, 'http://127.0.0.1:56321');
const sql = (statement) =>
  command(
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
    ],
    statement,
  );
const active = sql(
  "select jobid from cron.job where jobname='quicktrimr.payout_worker' and active",
);
assert.match(active, /^\d+$/);
const { users } = await makeUsers(stack);
const { clientA: client, barberA: barber } = users;
const alias = randomUUID().replaceAll('-', '');
const account = 'acct_Synthetic' + alias;
const platform = 'acct_LocalRecoveryTest';
const request = randomUUID();
const booking = randomUUID();
const earning = randomUUID();
sql(`select cron.alter_job(${active}, active=>false);`);
try {
  sql(`
    insert into public.profiles(id,role,verification_status)
      values(${q(client)},'client','not_started'),(${q(barber)},'barber','verified');
    insert into public.client_profiles(id) values(${q(client)});
    insert into public.barber_profiles(id) values(${q(barber)});
    insert into private.stripe_connect_accounts(barber_id,platform_account_id,stripe_account_id,
      account_status,charges_enabled,payouts_enabled,checked_at)
      values(${q(barber)},${q(platform)},${q(account)},'verified',true,true,clock_timestamp());
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status)
      values(${q(request)},${q(client)},${q(barber)},'available_now','accepted');
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,
      service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(booking)},${q(request)},${q(client)},${q(barber)},'available_now','completed',4500,20,4500,900,3600);
    insert into public.barber_earnings(id,booking_id,barber_id,status,gross_cents,commission_cents,barber_net_cents,available_at)
      values(${q(earning)},${q(booking)},${q(barber)},'available',4500,900,3600,'2026-11-15T22:59:59.999Z');
    select private.register_payout_run('2026-11-16');
    select private.queue_payout_run('2026-11-16');
  `);
  const item = sql(
    `select item_id from private.stripe_payout_earning_links where earning_id=${q(earning)}`,
  );
  const batch = sql(
    `select batch_id from public.payout_batch_items where id=${q(item)}`,
  );
  assert.match(batch, /^[a-f0-9-]{36}$/);
  const state = () =>
    sql(`select status from public.barber_earnings where id=${q(earning)}`);
  const due = () =>
    sql(
      `update private.payout_processing set due_at=clock_timestamp() where item_id=${q(item)};`,
    );
  const effects = new Map();
  const creationKeys = new Set();
  let number = 0;
  let denyWrite = new Set(['transfer', 'bank_payout']);
  const fetcher = (url, options) => {
    if (url.pathname.endsWith('/record_payout_provider_fact')) {
      const input = JSON.parse(options.body);
      const effect = effects.get(input.p_attempt);
      if (effect && denyWrite.delete(effect.operation))
        return Promise.resolve(new Response(null, { status: 503 }));
    }
    return fetch(url, options);
  };
  const handler = payoutHandler({
    supabaseUrl: stack.API_URL,
    serviceRoleKey: stack.SERVICE_ROLE_KEY,
    fetcher,
    log: { error() {} },
    provider: {
      eligible: async (job) => job.accountId === account,
      settled: async () => true,
      reconcile: async (_, attempt) => effects.get(attempt.id)?.fact ?? null,
      create: async (job, attempt) => {
        assert.equal(job.accountId, account);
        assert.equal(job.itemId, item);
        assert.equal(job.amountCents, 3600);
        assert.equal(
          attempt.key,
          [item, attempt.operation, attempt.id].join(':'),
        );
        assert.ok(
          !creationKeys.has(attempt.key),
          'No repeat provider create is allowed.',
        );
        creationKeys.add(attempt.key);
        const funding = attempt.operation === 'transfer';
        const fact = {
          id: (funding ? 'tr_' : 'po_') + 'Local' + alias + ++number,
          accountId: account,
          platformId: platform,
          amountCents: 3600,
          status: funding ? 'funded' : 'pending',
          ...(funding && { feeCents: 1, feeTransaction: 'txn_Local' + alias }),
        };
        effects.set(attempt.id, { operation: attempt.operation, fact });
        return fact;
      },
    },
  });
  const process = async () => {
    const reply = await handler(
      new Request('http://127.0.0.1/process-payout-batch', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + stack.SERVICE_ROLE_KEY },
        body: JSON.stringify({ batchId: batch }),
      }),
    );
    assert.equal(reply.status, 200, 'Disposable recovery call failed.');
    return reply.json();
  };
  await process(); // First provider effect succeeds; the provider write drops.
  assert.equal(creationKeys.size, 1);
  assert.equal(
    sql(
      `select reason from private.payout_processing where item_id=${q(item)}`,
    ),
    'provider_outcome_unknown',
  );
  sql(
    `update private.stripe_payout_attempts set created_at=clock_timestamp()-interval '25 hours' where item_id=${q(item)};`,
  );
  due();
  await process();
  assert.equal(
    sql(
      `select count(*) from private.stripe_payout_attempts where item_id=${q(item)} and stripe_transfer_id is not null`,
    ),
    '1',
  );
  assert.equal(creationKeys.size, 2); // One transfer, one bank payout.
  assert.equal(state(), 'queued_for_payout');
  due();
  await process(); // The second persistence failure recovers the specific bank ID.
  assert.equal(creationKeys.size, 2);
  assert.equal(state(), 'queued_for_payout');
  const firstPayout = [...effects.values()].find(
    (result) => result.operation === 'bank_payout',
  ).fact;
  firstPayout.status = 'paid';
  due();
  await process();
  assert.equal(state(), 'paid_out');

  firstPayout.status = 'failed';
  firstPayout.returnedFunds = false;
  sql(`
    do $$ declare notice private.stripe_financial_events; begin
      notice.account_id:=${q(account)};
      notice.object_id:=${q(firstPayout.id)};
      if private.apply_stripe_bank_payout(notice,
        jsonb_build_object('status','failed','amountCents',3600,'platformId',${q(platform)}))<>'applied'
        then raise exception 'late failure did not reconcile'; end if;
    end $$;
  `);
  assert.equal(state(), 'queued_for_payout');
  due();
  await process();
  assert.equal(
    creationKeys.size,
    2,
    'A failed payout with no settled return cannot be replaced.',
  );
  const next = sql(`select due_at=private.payout_next_run(statement_timestamp())
    from private.payout_processing where item_id=${q(item)}`);
  assert.equal(next, 't');
  firstPayout.returnedFunds = true;
  due();
  await process();
  assert.equal(
    creationKeys.size,
    2,
    'The returned-funds observation cannot itself create a replacement.',
  );
  due();
  for (let round = 0; round < 2; round++) {
    await Promise.all(Array.from({ length: 8 }, process));
  }
  assert.equal(creationKeys.size, 3);
  const replacement = [...effects.values()].at(-1).fact;
  replacement.status = 'paid';
  due();
  await process();
  assert.equal(state(), 'paid_out');
  assert.equal(
    sql(
      `select count(*) from private.stripe_payout_mappings where item_id=${q(item)} and is_current and terminal_status='paid'`,
    ),
    '1',
  );
  assert.equal(
    sql(
      `select sum(fee_cents) from private.payout_costs where item_id=${q(item)}`,
    ),
    '1',
  );
  assert.equal(
    sql(
      `select barber_net_cents from public.barber_earnings where id=${q(earning)}`,
    ),
    '3600',
  );
  console.log(
    'PASS At the simulated provider boundary, interrupted transfer and payout persistence recovered the original references after the key window, then late failure and concurrent replacement preserved one funding transfer and full entitlement.',
  );
} finally {
  sql(`select cron.alter_job(${active},active=>true);`);
}
