import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

import {
  adminPayoutAttentionSchema,
  adminPayoutBatchListSchema,
  adminPayoutDetailSchema,
} from '../../packages/validation/src/contracts/admin-payouts.ts';

import { assertRawBody } from './api-test-helpers.mjs';

export async function assertPayoutAdminDenied(rpc, token, reference) {
  for (const [name, body] of [
    ['admin_list_payout_batches', {}],
    ['admin_list_payout_attention', {}],
    ['admin_get_payout_record', { p_kind: 'batch', p_reference: reference }],
    ['admin_get_payout_record', { p_kind: 'item', p_reference: reference }],
    ['admin_get_payout_record', { p_kind: 'hold', p_reference: reference }],
  ]) {
    const result = await rpc(name, token, body);
    assert.ok(
      [401, 403].includes(result.status),
      'Payout data requires a dashboard admin.',
    );
    assertRawBody(
      Object.keys(result.body).sort(),
      ['code', 'details', 'hint', 'message'],
      'Denial fields',
    );
    assert.equal(result.body.details ?? null, null);
  }
}

export async function verifyAdminPayouts({
  page,
  rpc,
  token,
  localSql,
  client,
  barber,
  admin,
  newBarber,
}) {
  const [otherA, otherB, heldBarber] = await Promise.all([
    newBarber(),
    newBarber(),
    newBarber(),
  ]);
  const query = await readFile(
    new URL('./fixtures/admin-payouts.sql', import.meta.url),
    'utf8',
  );
  const fixture = JSON.parse(
    localSql(query, [
      '-v',
      'client=' + client.id,
      '-v',
      'barber=' + barber.id,
      '-v',
      'other_a=' + otherA.id,
      '-v',
      'other_b=' + otherB.id,
      '-v',
      'held_barber=' + heldBarber.id,
    ]),
  );
  const { batches, obligations, from, to } = fixture;
  const range = { p_from: from, p_to: to };
  const rawBatches = (input) => rpc('admin_list_payout_batches', token, input);
  const rawAttention = (input) =>
    rpc('admin_list_payout_attention', token, input);
  const rawDetail = (input) => rpc('admin_get_payout_record', token, input);
  async function safeRead(call, schema) {
    const response = await call;
    assert.equal(
      response.status,
      200,
      JSON.stringify(response.body, ['message', 'code', 'details']),
    );
    const result = schema.safeParse(response.body);
    assert.ok(result.success, 'Strict payout response allowlist');
    assert.doesNotMatch(
      JSON.stringify(response.body),
      /accountId|acct_|txn_|bankAccount|routingNumber|accountNumber|idempotency|client_secret|sk_test_|rawPayload|address|email|phone/i,
    );
    return result.data;
  }
  const list = (input = {}) =>
    safeRead(rawBatches(input), adminPayoutBatchListSchema);
  const attention = (input = {}) =>
    safeRead(rawAttention(input), adminPayoutAttentionSchema);
  const detail = (kind, reference, section, cursor) =>
    safeRead(
      rawDetail({
        p_kind: kind,
        p_reference: reference,
        p_section: section,
        p_cursor: cursor,
      }),
      adminPayoutDetailSchema,
    );
  const readState = () =>
    localSql(`select jsonb_build_object('status',b.status,'items',
    (select jsonb_object_agg(i.id,i.status) from public.payout_batch_items i where i.batch_id=b.id))
    from public.payout_batches b where id='${batches.mixed}'`);
  const snapshot = readState();
  const defaults = await list();
  assert.equal(
    defaults.to,
    localSql("select (now() at time zone 'Australia/Sydney')::date"),
  );
  assert.equal(
    (Date.parse(defaults.to) - Date.parse(defaults.from)) / 86_400_000,
    29,
  );
  const first = await list(range);
  const next = await list({ ...range, p_cursor: first.nextCursor });
  const all = [...first.rows, ...next.rows];
  assert.equal(first.rows.length, 20);
  assert.equal(next.rows.length, 4);
  assert.equal(new Set(all.map((row) => row.reference)).size, 24);
  assert.equal(all[0].reference, batches.fallback_paid);
  assert.equal(
    all[0].status,
    'processing',
    'Unconfirmed legacy status cannot claim bank payment',
  );
  const failedOnly = await list({ ...range, p_status: 'failed' });
  assertRawBody(
    failedOnly.rows.map((row) => row.reference),
    [batches.mixed],
    'Exact batch status server filter',
  );
  for (const invalid of [
    { ...range, p_status: 'available' },
    { ...range, p_status: 'failed', p_cursor: first.nextCursor },
    { ...range, p_from: '2020-01-01' },
    { p_from: from },
  ])
    assert.equal((await rawBatches(invalid)).status, 422);
  console.log(
    'PASS Batch history uses Sydney dates, bounded pages, exact statuses and safe legacy cut-off fallback',
  );

  const mixed = await detail('batch', batches.mixed);
  assert.equal(mixed.record.status, 'failed');
  assert.equal(mixed.record.paidItemCount, 1);
  assert.equal(mixed.record.itemCount, 3);
  assert.equal(mixed.record.recordedTotalCents, 15000);
  assert.equal(mixed.record.itemTotalCents, 12600);
  assert.equal(mixed.record.recordedFeeCents, 120);
  assert.equal(
    mixed.rows.reduce((total, row) => total + row.amountCents, 0),
    mixed.record.itemTotalCents,
  );
  const funded = mixed.rows.find(
    (row) => row.reference === obligations.funded_pending.item,
  );
  assert.equal(funded.status, 'processing');
  assert.match(funded.transferId, /^tr_QA/);
  assert.match(funded.bankPayoutId, /^po_QA/);
  assert.equal(funded.bankState, 'awaiting_confirmation');
  assert.ok(funded.estimatedArrival);
  console.log(
    'PASS Entitlement and recorded batch totals reconcile visibly; fees stay separate and funded pending payout is not labelled paid',
  );

  const issues = await attention();
  const findItem = (name) =>
    issues.items.rows.find((row) => row.reference === obligations[name].item);
  const late = findItem('late_failure');
  assert.equal(late.retryState, 'awaiting_return');
  assert.equal(late.bankState, 'failed');
  assert.equal(late.estimatedArrival, null);
  assert.ok(late.holdingDeadline && late.latestAlertAt && late.checkAfter);
  assert.match(late.nextAction, /returned funds/);
  const unknown = findItem('uncertain');
  assert.equal(unknown.retryState, 'reconciling');
  assert.equal(unknown.bankPayoutId, null);
  assert.equal(unknown.transferId, null);
  assert.equal(findItem('funded_pending'), undefined);
  assert.equal(findItem('bank_confirmed'), undefined);
  const held = issues.holds.rows.find((row) => row.barberId === heldBarber.id);
  assert.equal(held.amountCents, 1500);
  assert.equal('batchId' in held, false);
  assert.ok(held.latestAlertAt);
  assert.ok(Date.parse(late.attentionSince) < Date.parse(issues.serverNow));
  assert.equal((await rawAttention({ p_items: 'invalid' })).status, 422);
  const history = await detail(
    'item',
    obligations.late_failure.item,
    'history',
  );
  const changes = history.rows.filter(
    (row) => row.action === 'payout.stripe_bank_reconciled',
  );
  assertRawBody(
    changes.map((row) => [row.priorState, row.nextState]),
    [
      ['processing', 'paid'],
      ['paid', 'failed'],
    ],
    'Append-only correction sequence',
  );
  const attempts = await detail(
    'item',
    obligations.late_failure.item,
    'attempts',
  );
  assert.equal(attempts.rows.length, 2);
  assert.ok(attempts.rows.some((row) => row.bankStatus === 'failed'));
  const linked = await detail('item', obligations.late_failure.item);
  assert.equal(linked.rows[0].reference, obligations.late_failure.earning);
  assert.equal(linked.rows[0].bookingId, obligations.late_failure.booking);
  const hold = await detail('hold', heldBarber.id);
  assert.equal(hold.rows[0].reference, obligations.first_hold.earning);
  assert.equal(hold.rows[0].status, 'available');
  assert.equal(
    (await detail('hold', heldBarber.id, 'alerts')).rows[0].kind,
    'account_action_required',
  );
  assert.equal(
    (await rawDetail({ p_kind: 'item', p_reference: randomUUID() })).status,
    404,
  );
  assert.equal(
    (
      await rawDetail({
        p_kind: 'hold',
        p_reference: heldBarber.id,
        p_section: 'attempts',
      })
    ).status,
    422,
  );
  assert.equal(readState(), snapshot, 'Dashboard reads preserve money state.');
  console.log(
    'PASS Cross-batch late failure, unresolved attempt and first account hold remain visible with age, deadlines, notices and conditional retry guidance',
  );

  const origin = 'http://127.0.0.1:3102';
  const base = new URL('/payouts', origin);
  base.searchParams.set('from', from);
  base.searchParams.set('to', to);
  const evidence = resolve('docs/qa/evidence/P5-T10');
  await mkdir(evidence, { recursive: true });
  const screenshot = (name) =>
    page.locator('main').screenshot({ path: resolve(evidence, name + '.png') });
  const block = spawn(
    'docker',
    [
      'exec',
      '-i',
      'supabase_db_quicktrimr',
      'psql',
      '-XqAt',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    { stdio: ['pipe', 'pipe', 'ignore'] },
  );
  const released = once(block, 'exit');
  const rows = createInterface({ input: block.stdout });
  let opening;
  try {
    block.stdin.write(
      'begin; lock table public.payout_batches in access exclusive mode; select 1;\n',
    );
    assert.equal((await rows[Symbol.asyncIterator]().next()).value, '1');
    opening = page.goto(base.toString(), { waitUntil: 'commit' });
    const loading = page.getByText('Loading payout records…', { exact: true });
    await loading.waitFor({ timeout: 6000 });
    await loading.screenshot({ path: resolve(evidence, 'loading.png') });
  } finally {
    block.stdin.end('rollback;\n');
    await released;
    rows.close();
    await opening;
  }
  await page
    .getByRole('table', { name: 'Payout batches', exact: true })
    .waitFor();
  await screenshot('batches');
  await page.getByRole('link', { name: 'Next page', exact: true }).click();
  await page.getByRole('link', { name: 'First page', exact: true }).waitFor();
  await page.getByLabel('Status', { exact: true }).selectOption('failed');
  await page
    .getByRole('button', { name: 'Apply filters', exact: true })
    .click();
  await page.getByRole('link', { name: batches.mixed, exact: true }).click();
  await page.getByText('Batch total differs from the item total.').waitFor();
  await page.getByText('Awaiting bank confirmation', { exact: true }).waitFor();
  await screenshot('mixed-batch');
  await page.getByRole('link', { name: otherA.id, exact: true }).click();
  await page
    .getByRole('table', { name: 'Linked earnings', exact: true })
    .waitFor();
  await page
    .getByRole('link', { name: obligations.late_failure.booking, exact: true })
    .click();
  await page.waitForURL(`**/bookings/${obligations.late_failure.booking}`);
  await page.goBack();
  await page
    .getByRole('link', { name: obligations.late_failure.earning, exact: true })
    .click();
  await page
    .getByRole('heading', { name: 'Earning record', exact: true })
    .waitFor();
  await page.goto(
    origin +
      '/payouts/items/' +
      obligations.late_failure.item +
      '?section=history',
  );
  await page
    .getByRole('table', { name: 'Payout history', exact: true })
    .waitFor();
  await screenshot('late-failure');
  await page.goto(origin + '/payouts/attention');
  await page
    .getByRole('table', { name: 'Batch item issues', exact: true })
    .waitFor();
  await page
    .getByText('Awaiting Stripe reconciliation', { exact: true })
    .first()
    .waitFor();
  await screenshot('attention');
  await page.goto(origin + '/payouts/holds/' + heldBarber.id);
  await page
    .getByRole('link', { name: obligations.first_hold.earning, exact: true })
    .waitFor();
  await screenshot('account-hold');
  assert.equal(
    await page
      .getByRole('button', { name: /transfer|retry|payout|edit|bank/i })
      .count(),
    0,
  );
  await page.goto(base.toString() + '&status=queued');
  await page
    .getByRole('heading', {
      name: 'No payout batches match these filters',
      exact: true,
    })
    .waitFor();
  await screenshot('empty');
  await page.goto(origin + '/payouts?from=' + from);
  await page
    .getByRole('heading', {
      name: 'Payout filters could not be applied',
      exact: true,
    })
    .waitFor();
  await screenshot('error');
  assert.equal(
    localSql(`select count(*)>0 from public.audit_logs where actor_id='${admin.id}'
    and action='admin.payout_record_viewed' and entity_id='${batches.mixed}'`),
    't',
  );
  assert.equal(readState(), snapshot);
  console.log(
    'PASS Signed-in dashboard shows reconciled totals, saved payout corrections, booking and earning links, loading, empty and error states',
  );
  return batches.mixed;
}
