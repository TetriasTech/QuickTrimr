import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { DISPUTE_STATUS } from '../../packages/shared/src/index.ts';
import {
  adminGetDisputeDetailResponseSchema,
  adminListDisputesResponseSchema,
} from '../../packages/validation/src/contracts/index.ts';

import { assertRawBody } from './api-test-helpers.mjs';

const report = 'Synthetic QA report for the selected case.';
const hidden =
  /synthetic hidden|\+61400000000|example\.invalid|(?:ch|txn)_QADispute/i;
const queueRpc = 'admin_list_disputes';
const detailRpc = 'admin_get_dispute_detail';
const cursorFor = (filter, id, active = true) =>
  `${filter}:${active ? 1 : 0}:${id}`;

export async function assertDisputeReadsDenied(rpc, token, disputeId) {
  const results = await Promise.all([
    rpc(queueRpc, token, {}),
    rpc(detailRpc, token, { p_dispute_id: disputeId }),
  ]);
  for (const { status, body } of results) {
    assert.ok([401, 403].includes(status), 'Dispute read denies caller.');
    assertRawBody(
      Object.keys(body).sort(),
      ['code', 'details', 'hint', 'message'],
      'Denial only carries error fields',
    );
    assert.equal(body.details, null);
    assert.equal(body.hint, null);
    assert.ok(!JSON.stringify(body).includes(disputeId));
    assert.doesNotMatch(JSON.stringify(body), hidden);
  }
}

export async function verifyAdminDisputes({
  page,
  rpc,
  localSql,
  token,
  serviceToken,
  nonAdminTokens,
  client,
  barber,
  admin,
}) {
  const sql = await readFile(
    new URL('./fixtures/admin-disputes.sql', import.meta.url),
    'utf8',
  );
  const fixture = JSON.parse(
    localSql(sql, ['-v', 'client=' + client.id, '-v', 'barber=' + barber.id]),
  );
  const {
    focus,
    focusBooking,
    active,
    closed,
    missingEarning,
    availableEarning,
  } = fixture;
  const ids = (response) => response.results.map((item) => item.disputeId);
  const audit = [];
  const list = (input = {}) => rpc(queueRpc, token, input);
  const detail = (id, section = 'history', cursor = null) =>
    rpc(detailRpc, token, {
      p_dispute_id: id,
      p_section: section,
      p_cursor: cursor,
    });

  async function read(response, schema) {
    const { status, body } = await response;
    assert.equal(status, 200, 'Verified read succeeds.');
    const parsed = schema.safeParse(body);
    assert.ok(parsed.success, 'Raw response matches the strict allowlist.');
    assert.doesNotMatch(JSON.stringify(body), hidden);
    return parsed.data;
  }
  async function readQueue(input) {
    const data = await read(list(input), adminListDisputesResponseSchema);
    assert.ok(!JSON.stringify(data).includes(report));
    assert.ok(!JSON.stringify(data).includes('Synthetic Dispute Customer'));
    audit.push({
      action: 'admin.disputes_listed',
      entity: admin.id,
      metadata: null,
    });
    return data;
  }
  async function readDetail(id, section = 'history', cursor) {
    const data = await read(
      detail(id, section, cursor),
      adminGetDisputeDetailResponseSchema,
    );
    audit.push({
      action: 'admin.dispute_viewed',
      entity: id,
      metadata: { section },
    });
    return data;
  }
  const readFacts = () =>
    localSql(
      `
    select jsonb_build_object('dispute', to_jsonb(d), 'booking', to_jsonb(b), 'earning', to_jsonb(e),
      'historyCount', (select count(*) from public.booking_status_history where booking_id = b.id),
      'payment', (select jsonb_agg(to_jsonb(p)) from public.payments p where p.booking_id = b.id))
    from public.disputes d join public.bookings b on b.id = d.booking_id
    join public.barber_earnings e on e.booking_id = d.booking_id where d.id = :'focus'::uuid;
  `,
      ['-v', 'focus=' + focus],
    );
  const factsBefore = readFacts();

  for (const denied of [undefined, serviceToken, ...nonAdminTokens])
    await assertDisputeReadsDenied(rpc, denied, focus);

  const activePage = await readQueue();
  assertRawBody(
    ids(activePage),
    active.slice(0, 20),
    'Default active age and UUID order',
  );
  assert.equal(activePage.nextCursor, cursorFor('active', active[19]));
  const second = await readQueue({ p_cursor: activePage.nextCursor });
  assertRawBody(
    ids(second).slice(0, 2),
    active.slice(20),
    'Active continuation',
  );
  assert.ok(ids(second).every((id) => !ids(activePage).includes(id)));
  assert.ok(
    Date.parse(activePage.evaluatedAt) >
      Date.parse(activePage.results[0].createdAt),
  );
  assert.equal(
    activePage.results.find((row) => row.disputeId === focus).heldEarningCents,
    3603,
  );
  for (const id of [missingEarning, availableEarning]) {
    assert.equal(
      second.results.find((row) => row.disputeId === id).heldEarningCents,
      null,
    );
  }
  const activeTail = JSON.parse(
    localSql(`
    select jsonb_agg(id order by created_at, id) from
      (select id, created_at from public.disputes where status in ('open', 'under_review')
        order by created_at desc, id desc limit 2) tail;
  `),
  );
  const all = await readQueue({
    p_status: 'all',
    p_cursor: cursorFor('all', activeTail[0]),
    p_limit: 2,
  });
  assertRawBody(
    ids(all),
    [activeTail[1], closed[0]],
    'All page spans active and closed groups',
  );
  assert.equal(all.results[1].heldEarningCents, null);
  assert.equal(all.nextCursor, cursorFor('all', closed[0], false));
  const closedPage = await readQueue({
    p_status: 'all',
    p_cursor: all.nextCursor,
  });
  assert.equal(
    ids(closedPage)[0],
    closed[1],
    'Closed continuation uses descending UUID tie-break.',
  );
  assert.ok(
    closedPage.results.every(
      ({ status }) => !['open', 'under_review'].includes(status),
    ),
  );
  assert.ok(
    closedPage.results.every(
      ({ heldEarningCents }) => heldEarningCents === null,
    ),
  );
  for (const status of DISPUTE_STATUS) {
    const current = await readQueue({ p_status: status, p_limit: 1 });
    assert.ok(
      current.results.every((row) => row.status === status),
      'Every exact status filter supported',
    );
  }
  const empty = await readQueue({
    p_status: 'active',
    p_cursor: cursorFor('active', activeTail[1]),
  });
  assertRawBody(ids(empty), [], 'Empty result after the last active case');
  assert.equal(empty.nextCursor, null);

  const history = await readDetail(focus);
  assert.equal(history.dispute.description, report);
  assert.equal(history.dispute.reasonCategory, 'service_issue');
  assert.equal(history.dispute.bookingId, focusBooking);
  assert.equal(
    history.dispute.heldEarningCents,
    history.bookingRecord.earning.barberNetCents,
  );
  assertRawBody(
    history.dispute.customer,
    { reference: client.id, displayName: 'Synthetic Dispute Customer' },
    'Customer projection',
  );
  assertRawBody(
    history.dispute.barber,
    { reference: barber.id, displayName: 'Synthetic Dispute Barber' },
    'Barber projection',
  );
  assert.equal(history.bookingRecord.request.serviceName, 'Synthetic Fade');
  assert.equal(history.latestPayment.status, 'captured');
  assert.equal(history.latestPayment.capturedCents, 4503);
  assert.equal(history.latestPayment.refundedCents, 0);
  assert.ok(
    history.latestPayment.stripePaymentIntentId?.startsWith('pi_QADispute'),
  );
  assert.equal(history.bookingRecord.rows.length, 20);
  const tail = await readDetail(
    focus,
    'history',
    history.bookingRecord.nextCursor,
  );
  assert.equal(tail.bookingRecord.rows.length, 2);
  assert.equal(tail.bookingRecord.nextCursor, null);
  assert.equal(
    new Set(
      [...history.bookingRecord.rows, ...tail.bookingRecord.rows].map(
        ({ reference }) => reference,
      ),
    ).size,
    22,
  );
  assert.equal(tail.bookingRecord.rows[0].actorId, client.id);
  const payments = await readDetail(focus, 'payments');
  assertRawBody(
    payments.latestPayment,
    payments.bookingRecord.rows[0],
    'Latest payment uses the approved payment projection',
  );
  const sibling = await readDetail(focus, 'disputes');
  assert.equal(sibling.bookingRecord.rows.length, 2);
  assert.equal((await readDetail(missingEarning)).dispute.description, null);

  const errors = await Promise.all([
    list({ p_limit: 21 }),
    list({ p_limit: 0 }),
    list({ p_status: 'unknown' }),
    list({ p_cursor: 'malformed' }),
    list({ p_cursor: cursorFor('active', closed[0], false) }),
    list({ p_status: 'all', p_cursor: activePage.nextCursor }),
    list({ p_status: 'all', p_cursor: cursorFor('all', active[19], false) }),
    detail(focus, 'unknown'),
    detail(missingEarning, 'history', history.bookingRecord.nextCursor),
    detail(randomUUID()),
  ]);
  assertRawBody(
    errors.map(({ status }) => status),
    [422, 422, 422, 422, 422, 422, 422, 422, 422, 404],
    'Invalid input and missing records',
  );
  for (const { body } of errors) {
    assertRawBody(
      Object.keys(body).sort(),
      ['code', 'details', 'hint', 'message'],
      'Safe error envelope',
    );
    assert.doesNotMatch(JSON.stringify(body), hidden);
  }
  const persistedAudits = () =>
    JSON.parse(
      localSql(
        `
    select coalesce(jsonb_agg(jsonb_build_object('action', action, 'entity', entity_id, 'metadata', metadata)
      order by created_at, id), '[]')
    from public.audit_logs where actor_id = :'admin'::uuid and actor_role = 'admin'
      and entity_type in ('dispute_directory', 'dispute_detail')
      and previous_value is null and new_value is null and reason is null;
  `,
        ['-v', 'admin=' + admin.id],
      ),
    );
  assertRawBody(
    persistedAudits(),
    audit,
    'Only successful reads append minimal safe audits',
  );

  for (const [operator, sort, index] of [
    ['in', 'asc', 'disputes_open_overview_idx'],
    ['not in', 'desc', 'disputes_admin_closed_order_idx'],
  ]) {
    const plan = localSql(`
      set enable_seqscan = off;
      set enable_bitmapscan = off;
      set enable_sort = off;
      explain (format json) select id, booking_id, status, created_at from public.disputes
        where status ${operator} ('open', 'under_review') order by created_at ${sort}, id ${sort} limit 21;
    `);
    assert.ok(plan.includes(index), 'Matching index supports ordered page.');
  }

  const evidence = resolve(
    import.meta.dirname,
    '../../docs/qa/evidence/P5-T06',
  );
  await mkdir(evidence, { recursive: true });
  const screenshot = (name, fullPage = false) =>
    page.screenshot({ path: resolve(evidence, name + '.png'), fullPage });
  const origin = new URL(page.url()).origin;
  const disputeNav = page
    .getByRole('navigation', { name: 'Admin navigation' })
    .getByRole('link', { name: 'Disputes', exact: true });
  await disputeNav.click();
  const queue = page.getByRole('table', { name: 'Dispute queue' });
  const focusRow = queue
    .getByRole('row')
    .filter({ has: page.getByRole('link', { name: focus }) });
  await focusRow.getByText('A$36.03', { exact: true }).waitFor();
  await focusRow.getByText(/\d+ days? ago/).waitFor();
  const filter = page.getByLabel('Status', { exact: true });
  assert.equal(await filter.inputValue(), 'active');
  await screenshot('queue');
  await page.getByRole('button', { name: 'Next page' }).click();
  await queue.getByRole('link', { name: active[20] }).waitFor();
  await page.getByRole('button', { name: 'First page' }).click();
  await focusRow.waitFor();

  const apply = page.getByRole('button', { name: 'Apply filter' });
  const gate = Promise.withResolvers();
  const queueUrl = origin + '/disputes';
  await page.route(queueUrl, async (route) => {
    if (route.request().method() === 'POST') await gate.promise;
    await route.continue();
  });
  await filter.selectOption('resolved_partial_refund');
  await apply.click();
  try {
    await page.getByRole('status').getByText('Loading disputes…').waitFor();
    await screenshot('loading');
  } finally {
    gate.resolve();
  }
  await queue.getByRole('link', { name: closed[0] }).waitFor();
  await page.unroute(queueUrl);

  const emptyStatus = localSql(`
    select status from unnest(enum_range(null::public.dispute_status)) status
    where not exists (select from public.disputes d where d.status = status.status)
    limit 1;
  `);
  if (emptyStatus) {
    await filter.selectOption(emptyStatus);
    await apply.click();
    await page.getByRole('heading', { name: 'No disputes found' }).waitFor();
    await screenshot('empty-queue');
  }
  await filter.selectOption('active');
  await apply.click();
  await focusRow.getByRole('link', { name: focus }).click();
  await page.getByRole('heading', { name: 'Dispute record' }).waitFor();
  await page.getByText(report, { exact: true }).waitFor();
  await page
    .getByRole('link', { name: 'Synthetic Dispute Customer' })
    .waitFor();
  await page.getByRole('link', { name: 'Synthetic Dispute Barber' }).waitFor();
  await page.getByRole('heading', { name: 'Latest payment record' }).waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), hidden);
  assert.equal(
    await page
      .getByRole('button', {
        name: /resolve|refund|override|complete booking/i,
      })
      .count(),
    0,
  );
  await screenshot('detail', true);
  const sections = page.getByRole('navigation', {
    name: 'Booking record sections',
  });
  await page.getByRole('link', { name: 'Next page' }).click();
  await page.waitForURL((url) => url.searchParams.has('cursor'));
  const timeline = page.getByRole('table', {
    name: 'Status history',
    exact: true,
  });
  await timeline.waitFor();
  assert.equal(await timeline.getByRole('row').count(), 3);
  await sections.getByRole('link', { name: 'Payments', exact: true }).click();
  await page
    .getByRole('table', { name: 'Payments', exact: true })
    .getByText(history.latestPayment.stripePaymentIntentId)
    .waitFor();
  await page.goto(origin + '/disputes/' + focus + '?section=unknown');
  await page.getByRole('alert').getByText('Invalid dispute page').waitFor();
  await screenshot('error');

  await page.goto(origin + '/disputes/' + missingEarning);
  await page
    .getByRole('heading', { name: 'No status history to display' })
    .waitFor();
  await page.getByText('No payment recorded.', { exact: true }).waitFor();
  await screenshot('empty-detail', true);

  await page.goto(origin + '/');
  await page
    .getByRole('region', { name: 'Latest active dispute' })
    .getByRole('link')
    .click();
  await page.getByRole('heading', { name: 'Dispute record' }).waitFor();

  assert.equal(
    readFacts(),
    factsBefore,
    'Reading the dispute leaves booking, earning, payment and history unchanged.',
  );
  console.log(
    'Admin disputes passed: guarded reads, active and closed ordering, bounded pagination, exact held cents, safe details and audits, and Chromium loading, empty detail and error states.',
  );
  return focus;
}
