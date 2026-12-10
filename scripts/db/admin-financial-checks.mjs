import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

import {
  adminFinancialDetailSchema,
  adminFinancialListSchema,
} from '../../packages/validation/src/contracts/admin-financial-records.ts';

import { assertRawBody } from './api-test-helpers.mjs';

export async function assertFinancialReadsDenied(rpc, token, reference) {
  for (const kind of ['payments', 'earnings']) {
    for (const [operation, input] of [
      ['admin_list_financial_records', { p_kind: kind }],
      ['admin_get_financial_record', { p_kind: kind, p_reference: reference }],
    ]) {
      const { status, body } = await rpc(operation, token, input);
      assert.ok(
        [401, 403].includes(status),
        'Financial read denies the caller.',
      );
      assertRawBody(
        Object.keys(body).sort(),
        ['code', 'details', 'hint', 'message'],
        'Denial body has only safe fields',
      );
      assert.equal(body.details ?? null, null);
      assert.equal(body.hint ?? null, null);
    }
  }
}

export async function verifyAdminFinancial({
  page,
  rpc,
  token,
  localSql,
  client,
  barber,
  admin,
}) {
  const fixture = JSON.parse(
    localSql(
      await readFile(
        new URL('./fixtures/admin-financial.sql', import.meta.url),
        'utf8',
      ),
      [
        '-v',
        'client=' + client.id,
        '-v',
        'barber=' + barber.id,
        '-v',
        'admin=' + admin.id,
      ],
    ),
  );
  const day = '2026-10-04';
  const filters = { from: day, to: day, barberId: barber.id };
  const paymentFilters = { ...filters, clientId: client.id };
  const list = (kind, query = {}) =>
    rpc('admin_list_financial_records', token, {
      p_kind: kind,
      p_query: query,
    });
  const detail = (kind, reference, input = {}) =>
    rpc('admin_get_financial_record', token, {
      p_kind: kind,
      p_reference: reference,
      ...input,
    });
  async function parse(response, schema) {
    const result = await response;
    assert.equal(
      result.status,
      200,
      JSON.stringify(result.body, ['code', 'message', 'details']),
    );
    const parsed = schema.safeParse(result.body);
    assert.ok(
      parsed.success,
      'Raw financial response must match the strict safe-field schema.',
    );
    assert.doesNotMatch(
      JSON.stringify(result.body),
      /stripeCharge|balanceTransaction|last4|client_secret|paymentMethod|cardNumber|mobile|address|email|rawPayload/i,
    );
    return parsed.data;
  }
  const readList = (kind, query) =>
    parse(list(kind, query), adminFinancialListSchema);
  const readDetail = (kind, reference, input) =>
    parse(detail(kind, reference, input), adminFinancialDetailSchema);

  const initial = await readList('payments', { clientId: client.id });
  const today = localSql(
    "select (now() at time zone 'Australia/Sydney')::date",
  );
  assert.equal(initial.to, today);
  assert.equal(
    (Date.parse(initial.to) - Date.parse(initial.from)) / 86_400_000,
    29,
  );
  const first = await readList('payments', paymentFilters);
  const second = await readList('payments', {
    ...paymentFilters,
    cursor: first.nextCursor,
  });
  assert.equal(first.rows.length, 20);
  assert.equal(second.rows.length, 3);
  assert.equal(second.nextCursor, null);
  const all = [...first.rows, ...second.rows];
  assert.equal(new Set(all.map((row) => row.reference)).size, 23);
  assert.equal(all[0].reference, fixture.cancellation.payment);
  assert.equal(all.at(-1).reference, fixture.service.payment);
  for (const row of all) {
    assert.match(row.stripePaymentIntentId, /^pi_QA/);
    assert.equal(row.clientId, client.id);
    assert.ok(
      ![fixture.before.payment, fixture.after.payment].includes(row.reference),
    );
  }
  assertRawBody(
    first.totals,
    {
      count: 23,
      capturedCents: 99066,
      refundedCents: 7881,
      retainedCommissionCents: null,
      retainedFeeCents: null,
      platformNetCents: null,
      incompleteCommissionCount: 1,
      incompleteFeeCount: 2,
      incompleteNetCount: 2,
    },
    'Filtered exact captures/refunds with explicit incomplete counts',
  );
  assertRawBody(second.totals, first.totals, 'Totals cover all matching pages');
  assert.equal(
    first.totals.capturedCents,
    all.reduce((sum, row) => sum + row.capturedCents, 0),
  );
  assert.equal(
    first.totals.refundedCents,
    all.reduce((sum, row) => sum + row.confirmedRefundedCents, 0),
  );
  const hold = await readList('payments', {
    ...paymentFilters,
    status: 'authorised',
  });
  assert.equal(hold.totals.capturedCents, 0);
  assert.equal(hold.totals.refundedCents, 0);
  assert.equal(hold.totals.incompleteNetCount, 0);
  const cancelled = await readList('payments', {
    ...paymentFilters,
    status: 'partially_refunded',
    minGrossCents: 4503,
    maxGrossCents: 4503,
  });
  assert.equal(cancelled.totals.count, 1);
  assert.equal(cancelled.totals.retainedCommissionCents, 0);
  assert.equal(cancelled.totals.retainedFeeCents, 107);
  assert.equal(cancelled.totals.platformNetCents, -107);
  const full = await readList('payments', {
    ...paymentFilters,
    status: 'refunded',
  });
  assert.equal(full.totals.platformNetCents, -107);
  assert.equal(full.rows[0].barberEntitlementCents, 0);
  assert.equal(
    (await readList('payments', { ...paymentFilters, minGrossCents: 4504 }))
      .totals.count,
    0,
  );
  assert.equal(
    (await readList('payments', { ...paymentFilters, clientId: randomUUID() }))
      .totals.count,
    0,
  );
  for (const invalid of [
    { ...paymentFilters, limit: 21 },
    { ...paymentFilters, limit: 0 },
    { ...paymentFilters, limit: '20' },
    { ...paymentFilters, cursor: first.nextCursor, status: 'captured' },
    { ...paymentFilters, from: '2026-04-01' },
    { ...paymentFilters, from: '2026-02-30' },
    { ...paymentFilters, to: '2027-01-02' },
    { ...paymentFilters, maxGrossCents: 2, minGrossCents: 3 },
    { ...paymentFilters, status: 'paid_out' },
    { ...paymentFilters, clientId: 'invalid' },
    { ...paymentFilters, amount: 7 },
    { from: day },
  ])
    assert.equal((await list('payments', invalid)).status, 422);
  const maximum = await readList('payments', {
    ...paymentFilters,
    to: '2027-01-01',
  });
  assert.equal(
    maximum.totals.count,
    24,
    'The 90th inclusive calendar day is allowed.',
  );
  console.log(
    'PASS Sydney DST date bounds, exact filters, reference ordering, 20-row keyset pages, Stripe intent and full-filter capture/refund totals',
  );
  console.log(
    'PASS Missing fee and provider discrepancy withheld affected totals; cancellation and full-refund cases retained zero commission and a negative net',
  );
  const earnFirst = await readList('earnings', filters);
  const earnSecond = await readList('earnings', {
    ...filters,
    cursor: earnFirst.nextCursor,
  });
  assert.equal(earnFirst.rows.length, 20);
  assert.equal(earnSecond.rows.length, 2);
  assert.equal(earnFirst.totals.count, 22);
  assertRawBody(
    earnSecond.totals,
    earnFirst.totals,
    'Earning totals are identical across pages',
  );
  for (const key of ['grossCents', 'commissionCents', 'barberNetCents'])
    assert.equal(
      earnFirst.totals[key],
      [...earnFirst.rows, ...earnSecond.rows].reduce(
        (sum, row) => sum + row[key],
        0,
      ),
    );
  const reversal = await readList('earnings', {
    ...filters,
    status: 'reversed',
  });
  assert.equal(reversal.totals.barberNetCents, 0);
  console.log(
    'PASS Earning status, date and barber filters retain separate original and adjusted values with filtered exact-cent totals',
  );

  const cancelDetail = await readDetail(
    'payments',
    fixture.cancellation.payment,
  );
  assert.equal(cancelDetail.record.bookingId, fixture.cancellation.booking);
  assert.equal(cancelDetail.record.earningId, fixture.cancellation.earning);
  assert.equal(cancelDetail.rows[0].reference, fixture.cancellation.refund);
  assert.equal(cancelDetail.record.originalCommissionCents, 900);
  assert.equal(cancelDetail.record.retainedCommissionCents, 0);
  assert.equal(cancelDetail.record.barberEntitlementCents, 1125);
  const partialService = await readDetail('payments', fixture.before.payment);
  assert.equal(partialService.record.originalCommissionCents, 900);
  assert.equal(partialService.record.confirmedRefundedCents, 2001);
  assert.equal(partialService.record.retainedCommissionCents, 500);
  assert.equal(partialService.record.barberEntitlementCents, 2002);
  assert.equal(partialService.record.platformNetCents, 393);
  const earnDetail = await readDetail('earnings', fixture.cancellation.earning);
  assert.equal(earnDetail.record.paymentId, fixture.cancellation.payment);
  assert.equal(earnDetail.rows[0].reference, fixture.cancellation.refund);
  assert.equal(earnDetail.record.bookingId, fixture.cancellation.booking);
  assert.equal(
    (
      await detail('payments', fixture.service.payment, {
        p_refund: fixture.cancellation.refund,
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await detail('payments', fixture.service.payment, {
        p_cursor: fixture.cancellation.refund,
      })
    ).status,
    422,
  );
  const review = await readDetail('payments', fixture.unmatched.payment, {
    p_section: 'reviews',
  });
  assert.equal(review.rows[0].source, 'unmatched_refund');
  assert.equal(review.rows[0].amountCents, 700);
  assert.equal(review.record.confirmedRefundedCents, 0);
  assert.equal(review.record.platformNetCents, null);
  assert.equal(
    localSql(`select provolatile='s' and not has_function_privilege('authenticated',oid,'execute')
    from pg_proc where oid='private.admin_financial_record(text,uuid,text,uuid,uuid)'::regprocedure`),
    't',
  );
  const indexPlan = localSql(`begin; set local enable_seqscan=off;
    explain (costs off) select id from public.payments where created_at >= '2026-10-03T14:00:00Z'
      and created_at < '2026-10-04T13:00:00Z' order by created_at desc,id desc limit 21;
    explain (costs off) select id from public.barber_earnings where created_at >= '2026-10-03T14:00:00Z'
      and created_at < '2026-10-04T13:00:00Z' order by created_at desc,id desc limit 21;
    rollback;`);
  assert.match(indexPlan, /payments_admin_created_idx/);
  assert.match(indexPlan, /earnings_admin_created_idx/);
  console.log(
    'PASS Strict read projections, matched refund ownership, separate provider review records and indexed date bounds',
  );

  const origin = 'http://127.0.0.1:3102';
  const base = new URL('/payments', origin);
  for (const [key, value] of Object.entries(paymentFilters))
    base.searchParams.set(key, value);
  const evidence = resolve('docs/qa/evidence/P5-T09');
  await mkdir(evidence, { recursive: true });
  const screenshot = (name) =>
    page.locator('main').screenshot({ path: resolve(evidence, name + '.png') });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  // Delay only the local test query to see the actual route fallback.
  const blockingRead = spawn(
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
  const released = once(blockingRead, 'exit');
  const blockOutput = createInterface({ input: blockingRead.stdout });
  let opening;
  try {
    blockingRead.stdin.write(
      'begin; lock table public.payments in access exclusive mode; select 1;\n',
    );
    assert.equal((await blockOutput[Symbol.asyncIterator]().next()).value, '1');
    opening = page.goto(base.toString(), { waitUntil: 'commit' });
    const loading = page.getByText('Loading financial records…', {
      exact: true,
    });
    await loading.waitFor({ timeout: 6000 });
    await loading.screenshot({ path: resolve(evidence, 'loading.png') });
  } finally {
    blockingRead.stdin.end('rollback;\n');
    await released;
    blockOutput.close();
    await opening;
  }
  await heading('Totals for all matching records').waitFor();
  await page
    .getByText('Unavailable · 2 affected', { exact: true })
    .first()
    .waitFor();
  await screenshot('payments');
  await page.getByRole('link', { name: 'Next page', exact: true }).click();
  await page.getByText(fixture.service.intent, { exact: true }).waitFor();
  await page.getByText(/23 matching payments/).waitFor();
  await page.getByRole('link', { name: 'First page', exact: true }).click();
  await page
    .getByLabel('Status', { exact: true })
    .selectOption('partially_refunded');
  await page.getByRole('button', { name: 'Apply filters' }).click();
  await page.getByText(/1 matching payments/).waitFor();
  await page.getByText('-A$1.07', { exact: true }).first().waitFor();
  await page.getByRole('link', { name: 'Payment detail', exact: true }).click();
  await heading('Cancellation reconciliation').waitFor();
  await screenshot('cancellation');
  await page
    .getByRole('link', { name: fixture.cancellation.earning, exact: true })
    .click();
  await heading('Earning record').waitFor();
  await page
    .getByRole('link', { name: fixture.cancellation.payment, exact: true })
    .click();
  await heading('Payment record').waitFor();
  await page
    .getByRole('link', { name: fixture.cancellation.booking, exact: true })
    .click();
  await heading('Booking record').waitFor();
  await page.getByRole('link', { name: 'Refunds', exact: true }).click();
  await page
    .getByRole('link', { name: fixture.cancellation.stripeRefund, exact: true })
    .click();
  await heading('Refund record').waitFor();
  await page.getByRole('link', { name: 'All refunds', exact: true }).click();
  await heading('Payment record').waitFor();
  await page.goto(
    origin + '/payments/' + fixture.unmatched.payment + '?section=reviews',
  );
  await page.getByRole('table', { name: 'Provider review records' }).waitFor();
  await screenshot('provider-review');
  const earnings = new URL('/payments/earnings', origin);
  for (const [key, value] of Object.entries(filters))
    earnings.searchParams.set(key, value);
  await page.goto(earnings.toString());
  await page.getByRole('table', { name: 'Earnings', exact: true }).waitFor();
  await screenshot('earnings');
  await page.goto(base.toString() + '&minGross=999');
  await heading('No payments match these filters').waitFor();
  await screenshot('empty');
  await page.goto(
    base.toString().replace('from=2026-10-04', 'from=2026-01-01'),
  );
  await heading('Filters could not be applied').waitFor();
  await screenshot('error');
  assert.equal(
    localSql(`select count(*) > 0 from public.audit_logs where actor_id='${admin.id}'
    and action='admin.financial_record_viewed' and entity_id='${fixture.cancellation.payment}'`),
    't',
  );
  console.log(
    'PASS Signed-in dashboard filtering, pagination, bidirectional booking/payment/earning/refund links, provider review, loading, empty and error states',
  );
  return fixture.cancellation.payment;
}
