import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import { adminViewPlatformAnalyticsResponseSchema } from '../../packages/validation/src/contracts/index.ts';

import { assertRawBody } from './api-test-helpers.mjs';

const first = '2026-10-04';
const olderDay = '2026-01-01';

const headings = {
  awaiting_capture: 'Bookings awaiting capture',
  failed_capture: 'Failed payment captures',
  open_disputes: 'Open disputes',
  failed_payouts: 'Failed payout items',
};

export async function assertOverviewDenied(overview, token) {
  const result = await overview(token, { p_attention: 'open_disputes' });
  assert.ok(
    [401, 403].includes(result.status),
    'RPC rejected unauthorized caller.',
  );
  assert.ok(
    !/clientCount|paymentCounts|openDisputeCount|"rows"|"reference"/.test(
      JSON.stringify(result.body),
    ),
    'Denied body has no overview data.',
  );
}

export async function verifyAdminOverview({ page, overview, token, localSql }) {
  const read = async (params = {}) => {
    const result = await overview(token, params);
    assert.equal(result.status, 200, 'Authorized overview request');
    return adminViewPlatformAnalyticsResponseSchema.parse(result.body);
  };
  const initial = await read();
  const expectedCounts = JSON.parse(
    localSql(`
    select jsonb_build_array(
      (select count(*) from public.profiles where role='client'),
      (select count(*) from public.profiles where role='barber'),
      (select count(*) from public.bookings where status in (
        'accepted_pending_payment','paid_confirmed','on_the_way','arrived',
        'completed_by_barber','completion_prompt_sent','disputed'
      )),
      (select count(*) from public.disputes where status in ('open','under_review')),
      (select count(*) from public.bookings where status='accepted_pending_payment'),
      (select count(*) from public.payments where status='capture_failed'),
      (select count(*) from public.payout_batch_items where status='failed')
    );`),
  );
  function liveCounts(data) {
    return [
      data.clientCount,
      data.barberCount,
      data.activeBookingCount,
      data.openDisputeCount,
      data.acceptedPendingPaymentCount,
      data.captureFailedCount,
      data.failedPayoutItemCount,
    ];
  }
  assertRawBody(
    liveCounts(initial),
    expectedCounts,
    'Current counts match the database',
  );
  assert.ok(
    expectedCounts.every((count) => count > 0),
    'Apply the local P0-T12 seed before verifying attention.',
  );
  assert.equal(
    Date.parse(initial.range.to) - Date.parse(initial.range.from),
    29 * 86_400_000,
  );
  await page
    .getByRole('heading', { name: 'Operations overview', exact: true })
    .waitFor();
  await page
    .getByRole('heading', { name: 'Needs attention', exact: true })
    .waitFor();
  assert.equal(
    await page.getByLabel('Start date').inputValue(),
    initial.range.from,
  );
  assert.equal(
    await page.getByLabel('End date').inputValue(),
    initial.range.to,
  );

  const emptyDate = await read({ p_from: olderDay, p_to: olderDay });
  assertRawBody(emptyDate.paymentCounts, [], 'Old date payment empty state');
  assertRawBody(emptyDate.earningCounts, [], 'Old date earning empty state');
  assertRawBody(
    liveCounts(emptyDate),
    expectedCounts,
    'Old dates preserve all current attention',
  );
  const seedDate = await read({ p_from: '2026-10-08', p_to: '2026-10-08' });
  assert.ok(
    seedDate.paymentCounts.some(
      ({ status, count }) => status === 'capture_failed' && count > 0,
    ),
  );
  assert.ok(
    seedDate.earningCounts.some(
      ({ status, count }) => status === 'reversed' && count > 0,
    ),
  );
  assertRawBody(
    liveCounts(seedDate),
    expectedCounts,
    'Date filtering only changes period breakdowns',
  );
  const dst = await read({ p_from: first, p_to: first });
  const explicit = await read({
    p_from: '2026-10-03T14:00:00Z',
    p_to: '2026-10-04T13:00:00Z',
  });
  assertRawBody(
    dst,
    explicit,
    'Sydney daylight saving short day uses exact UTC boundaries',
  );
  const exact = await read({ p_from: '2026-01-01', p_to: '2026-03-31' });
  assert.equal(exact.range.maxDays, 90);
  for (const [params, field] of [
    [{ p_from: olderDay }, 'to'],
    [{ p_from: '2026-02-30', p_to: '2026-03-01' }, 'from'],
    [{ p_from: '2026-02-01', p_to: olderDay }, 'to'],
    [{ p_from: olderDay, p_to: '2026-04-01' }, 'to'],
    [{ p_attention: 'unknown' }, 'attention'],
    [{ p_after_at: '2026-01-01T00:00:00Z' }, 'after'],
  ]) {
    const rejected = await overview(token, params);
    assert.equal(rejected.status, 422);
    assert.equal(rejected.body.details, field);
    assert.ok(!Object.hasOwn(rejected.body, 'clientCount'));
  }

  const evidence = resolve(
    import.meta.dirname,
    '../../apps/admin/test-results/P5-T01',
  );
  await mkdir(evidence, { recursive: true });
  const main = page.getByRole('main');
  await main.screenshot({
    path: resolve(evidence, 'overview.png'),
  });

  await page.getByLabel('Start date').fill(olderDay);
  await page.getByLabel('End date').fill(olderDay);
  await page.getByRole('button', { name: 'Apply date range' }).click();
  await page.waitForURL((url) => url.searchParams.get('from') === olderDay);
  assert.equal(
    await page.getByText('No records in this date range.').count(),
    2,
  );
  for (const [kind, heading] of Object.entries(headings)) {
    const data = await read({
      p_from: olderDay,
      p_to: olderDay,
      p_attention: kind,
    });
    assert.equal(data.attention.kind, kind);
    assert.ok(
      data.attention.rows.length > 0 && data.attention.rows.length <= 20,
    );
    for (const row of data.attention.rows) {
      assertRawBody(
        Object.keys(row).sort(),
        ['createdAt', 'reference', 'status'],
        'Attention projection has no personal fields.',
      );
    }
    const keys = data.attention.rows.map(
      (row) => `${new Date(row.createdAt).toISOString()} ${row.reference}`,
    );
    assertRawBody(
      keys,
      [...keys].sort(),
      'Oldest-first deterministic attention order',
    );
    await page.getByRole('link', { name: new RegExp(`^${heading}`) }).click();
    await page.waitForURL((url) => url.searchParams.get('attention') === kind);
    assert.equal(
      await page.getByRole('table').getByRole('row').count(),
      data.attention.rows.length + 1,
    );
    assert.equal(
      await page
        .getByRole('table')
        .getByText(data.attention.rows[0].reference, { exact: true })
        .count(),
      1,
    );
    if (data.attention.nextCursor) {
      const next = await read({
        p_from: olderDay,
        p_to: olderDay,
        p_attention: kind,
        p_after_at: data.attention.nextCursor.createdAt,
        p_after_id: data.attention.nextCursor.reference,
      });
      await page.getByRole('link', { name: 'Next page', exact: true }).click();
      await page.waitForURL((url) => url.searchParams.has('afterId'));
      await page
        .getByRole('table')
        .getByText(next.attention.rows[0].reference, { exact: true })
        .waitFor();
      assert.ok(
        next.attention.rows.every((nextRow) =>
          data.attention.rows.every(
            (row) => row.reference !== nextRow.reference,
          ),
        ),
      );
    }
  }
  await main.screenshot({
    path: resolve(evidence, 'attention.png'),
  });
  const afterLast = new URL('/?attention=open_disputes', page.url());
  afterLast.searchParams.set('afterAt', '2099-01-01T00:00:00Z');
  afterLast.searchParams.set('afterId', '12345678-1234-4234-8234-123456789012');
  await page.goto(afterLast.href);
  await page.getByRole('heading', { name: 'No items on this page' }).waitFor();
  await page.goto(new URL('/?from=2026-01-01&to=2026-04-01', page.url()).href);
  await page
    .getByRole('alert')
    .getByText(/within the allowed limit/)
    .waitFor();
  await main.screenshot({
    path: resolve(evidence, 'range-error.png'),
  });

  // P0-T12 seeds both open dispute states. Page the same SQL at one row in a
  // direct database check so the test exercises the cursor without adding money records.
  const pagination = JSON.parse(
    localSql(`
    with head as (select private.admin_overview_attention_page('open_disputes', null, null, 1) as result)
    select jsonb_build_object('head', head.result, 'tail',
      private.admin_overview_attention_page('open_disputes',
        (head.result#>>'{nextCursor,createdAt}')::timestamptz,
        (head.result#>>'{nextCursor,reference}')::uuid, 1))
    from head;`),
  );
  assert.ok(pagination.head.nextCursor, 'Seed has another open dispute.');
  assert.equal(pagination.head.rows.length, 1);
  assert.equal(pagination.tail.rows.length, 1);
  assert.notEqual(
    pagination.head.rows[0].reference,
    pagination.tail.rows[0].reference,
  );

  const countsSource = localSql(
    `select prosrc from pg_proc where oid = 'private.admin_overview_counts(timestamptz,timestamptz)'::regprocedure;`,
  );
  const countsQuery = countsSource
    .replaceAll('start_at', "'2026-10-03T14:00:00Z'::timestamptz")
    .replaceAll('end_at', "'2026-10-04T13:00:00Z'::timestamptz");
  const countsPlan = JSON.parse(
    localSql(`explain (format json, costs false) ${countsQuery}`),
  );
  const attentionSource = localSql(
    `select prosrc from pg_proc where oid = 'private.admin_overview_attention_page(text,timestamptz,uuid,integer)'::regprocedure;`,
  );
  const attentionQuery = attentionSource
    .replaceAll('requested_kind', "'open_disputes'")
    .replaceAll('after_id', 'null::uuid')
    .replaceAll('after_at', 'null::timestamptz')
    .replaceAll('page_size', '20');
  const indexPlan = JSON.parse(
    localSql(
      `set enable_seqscan=off; explain (format json, costs false) ${attentionQuery}`,
    ),
  );
  assert.match(JSON.stringify(countsPlan), /"Node Type":"Aggregate"/);
  assert.match(JSON.stringify(indexPlan), /"Node Type":"Limit"/);
  assert.match(
    JSON.stringify(indexPlan),
    /"Index Name":"disputes_open_overview_idx"/,
  );
  console.log(
    'Admin overview passed: current totals, all four filtered browser links, date validation and DST, empty/error states, private projection, stable keyset pagination, aggregate and bounded index plans.',
  );
}
