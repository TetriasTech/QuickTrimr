import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  adminGetBookingDetailResponseSchema,
  adminListBookingsResponseSchema,
} from '../../packages/validation/src/contracts/index.ts';

import { assertRawBody } from './api-test-helpers.mjs';

export async function assertBookingReadsDenied(rpc, token, bookingId) {
  for (const [operation, input] of [
    ['admin_list_bookings', {}],
    ['admin_get_booking_detail', { p_booking_id: bookingId }],
  ]) {
    const { status, body } = await rpc(operation, token, input);
    assert.ok([401, 403].includes(status), 'Booking RPC denied access.');
    assertRawBody(
      Object.keys(body).sort(),
      ['code', 'details', 'hint', 'message'],
      'Denial fields',
    );
    assert.ok(body.details === null && body.hint === null);
  }
}

export async function verifyAdminBookings({
  page,
  rpc,
  token,
  localSql,
  client,
  barber,
  admin,
}) {
  const params = [
    '-v',
    'client=' + client.id,
    '-v',
    'barber=' + barber.id,
    '-v',
    'admin=' + admin.id,
  ];
  const fixtureSQL = await readFile(
    new URL('./fixtures/admin-bookings.sql', import.meta.url),
    'utf8',
  );
  const fixture = JSON.parse(localSql(fixtureSQL, params));
  assert.equal(
    localSql(`
      select provolatile = 's'
        and not has_function_privilege('authenticated', oid, 'execute')
      from pg_proc where oid = 'private.admin_booking_record(uuid,text,text)'::regprocedure;
    `),
    't',
    'The private detail projection uses one statement snapshot.',
  );
  const { auto, pending, cancelled, before, after } = fixture.records;
  const directoryAudit = {
    action: 'admin.bookings_listed',
    entity: admin.id,
    metadata: null,
  };
  const expectedAudit = [];
  const list = (input = {}) => rpc('admin_list_bookings', token, input);
  const detail = (id, section = 'history', cursor = undefined) =>
    rpc('admin_get_booking_detail', token, {
      p_booking_id: id,
      p_section: section,
      p_cursor: cursor,
    });

  async function read(result, schema) {
    const response = await result;
    assert.equal(response.status, 200, 'Allowed booking read succeeds.');
    const parsed = schema.safeParse(response.body);
    assert.ok(parsed.success, 'Raw response matches its strict allowlist.');
    return parsed.data;
  }
  async function readList(input) {
    const data = await read(list(input), adminListBookingsResponseSchema);
    expectedAudit.push(directoryAudit);
    return data;
  }
  async function readDetail(id, section, cursor) {
    const data = await read(
      detail(id, section, cursor),
      adminGetBookingDetailResponseSchema,
    );
    expectedAudit.push({
      action: 'admin.booking_viewed',
      entity: id,
      metadata: { section },
    });
    return data;
  }
  const refs = (data) => data.results.map((row) => row.bookingId);

  const day = '2026-10-04';
  const filters = {
    p_client_id: client.id,
    p_barber_id: barber.id,
    p_from: day,
    p_to: day,
  };
  const first = await readList(filters);
  assert.equal(first.results.length, 20);
  const second = await readList({ ...filters, p_cursor: first.nextCursor });
  const all = [...refs(first), ...refs(second)];
  assert.equal(second.results.length, 2);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set(all).size, 22);
  assert.equal(all[0], pending.booking, 'Last Sydney microsecond is included.');
  assert.equal(all.at(-1), auto.booking, 'First Sydney midnight is included.');
  assert.ok(!all.includes(before.booking) && !all.includes(after.booking));
  assert.ok(
    first.results.every(
      (row) => row.clientId === client.id && row.barberId === barber.id,
    ),
  );
  assertRawBody(
    refs(
      await readList({
        ...filters,
        p_status: 'accepted_pending_payment',
        p_type: 'available_now',
      }),
    ),
    [pending.booking],
    'The stuck capture filter combines with booking type.',
  );
  assertRawBody(
    refs(await readList({ p_reference: auto.request })),
    [auto.booking],
    'Linked request search',
  );
  assertRawBody(
    refs(await readList({ p_reference: auto.booking.toUpperCase() })),
    [auto.booking],
    'Exact booking search',
  );
  assert.equal(
    (await readList({ ...filters, p_client_id: randomUUID() })).results.length,
    0,
  );
  assert.equal(
    (await readList({ ...filters, p_barber_id: randomUUID() })).results.length,
    0,
  );
  assert.equal((await readList({ ...filters, p_limit: 1 })).results.length, 1);
  const upper = await readList({ p_reference: after.booking, p_to: day });
  assert.equal(upper.results.length, 0);
  const lower = await readList({ p_reference: auto.booking, p_from: day });
  assertRawBody(refs(lower), [auto.booking], 'One-sided lower bound');

  const history = await readDetail(auto.booking, 'history');
  assert.equal(history.booking.status, 'completed');
  assert.equal(history.request.serviceName, 'Synthetic Haircut');
  assert.equal(history.request.servicePriceCents, 4503);
  assert.equal(history.request.commissionCents, 900);
  assert.equal(history.request.cancellationRefundPct, 75);
  assert.equal(history.earning.status, 'available');
  assert.equal(history.earning.barberNetCents, 3603);
  const historyNext = await readDetail(
    auto.booking,
    'history',
    history.nextCursor,
  );
  const historyRows = [...history.rows, ...historyNext.rows];
  assertRawBody(
    historyRows.map((item) => item.reference),
    fixture.history,
    'Full chronology with tied timestamps.',
  );
  assert.equal(historyNext.nextCursor, null);
  assert.ok(
    historyRows.some(
      (item) =>
        item.actorRole === 'barber' &&
        item.actorId === barber.id &&
        item.toStatus === 'completed_by_barber',
    ),
  );
  assert.ok(
    historyRows.some(
      (item) =>
        item.actorId === null &&
        item.actorRole === null &&
        item.toStatus === 'completed' &&
        item.reason === 'RULE-COMPLETE-02',
    ),
  );

  const recovered = await readDetail(pending.booking, 'payments');
  assert.equal(recovered.booking.status, 'accepted_pending_payment');
  assert.equal(recovered.request.cancellationRefundPct, 50);
  const payment = recovered.rows[0];
  assert.equal(payment.status, 'capture_failed');
  assert.equal(payment.capturedCents, 0);
  assert.equal(payment.grossCents, 4503);
  assert.ok(payment.recoveryDeadline);
  assert.ok(payment.stripePaymentIntentId?.startsWith('pi_QA'));
  assert.ok(payment.retiredStripePaymentIntentId?.startsWith('pi_RetiredQA'));
  assert.equal(
    (await readDetail(auto.booking, 'payments')).rows[0].capturedCents,
    4503,
  );
  const dispute = await readDetail(cancelled.booking, 'disputes');
  assert.equal(dispute.rows[0].reasonCategory, 'service_not_delivered');
  assert.equal(dispute.cancellation.ruleApplied, 'RULE-CANCEL-03');
  assert.equal(dispute.cancellation.refundCents, 3378);
  assert.equal(dispute.cancellation.status, 'succeeded');
  assert.equal(
    Date.parse(dispute.booking.scheduledFor) -
      Date.parse(dispute.cancellation.confirmedAt),
    3_600_000,
    'Cancellation fixture records an event within its scheduled window.',
  );
  const refunds = await readDetail(cancelled.booking, 'refunds');
  assert.ok(refunds.rows[0].refundId.startsWith('re_QA'));
  assert.equal(refunds.rows[0].refundCents, 3378);
  assert.equal(refunds.rows[0].status, 'succeeded');
  assert.deepEqual((await readDetail(pending.booking, 'refunds')).rows, []);
  assert.equal(
    (await readDetail(after.booking, 'history')).request.serviceName,
    null,
  );
  const legacyPayment = (await readDetail(before.booking, 'payments')).rows[0];
  assert.equal(legacyPayment.stripePaymentIntentId, null);
  assert.equal(legacyPayment.capturedCents, null);

  const rejected = await Promise.all([
    list({ p_limit: 21 }),
    list({ p_limit: 0 }),
    list({ p_status: 'wrong' }),
    list({ p_reference: 'not-a-reference' }),
    list({ p_from: '2026-10-05', p_to: day }),
    list({ p_to: '2026-02-30' }),
    detail(cancelled.booking, 'history', history.nextCursor),
    detail(pending.booking, 'refunds', refunds.rows[0].reference),
    detail(auto.booking, 'unknown'),
    detail(randomUUID()),
  ]);
  assertRawBody(
    rejected.map(({ status }) => status),
    [422, 422, 422, 422, 422, 422, 422, 422, 422, 404],
    'Validate dates, bounds, cross-booking cursors and missing bookings.',
  );
  assert.ok(
    rejected.every(
      ({ body }) =>
        body.booking === undefined &&
        body.rows === undefined &&
        body.results === undefined,
    ),
  );

  const readAudits = () =>
    JSON.parse(
      localSql(
        `
    select coalesce(jsonb_agg(jsonb_build_object(
      'action', action, 'entity', entity_id, 'metadata', metadata
    ) order by created_at, id), '[]'::jsonb)
    from public.audit_logs where actor_id = :'admin'::uuid and actor_role = 'admin'
      and entity_type in ('booking_directory', 'booking_detail')
      and previous_value is null and new_value is null and reason is null;
  `,
        params,
      ),
    );
  assertRawBody(
    readAudits(),
    expectedAudit,
    'Each successful read appends only safe audit fields.',
  );

  const evidence = resolve(
    import.meta.dirname,
    '../../docs/qa/evidence/P5-T04',
  );
  await mkdir(evidence, { recursive: true });
  const origin = new URL(page.url()).origin;
  const screenshot = (name) =>
    page.locator('main').screenshot({ path: resolve(evidence, name + '.png') });
  await page
    .getByRole('navigation', { name: 'Admin navigation' })
    .getByRole('link', { name: 'Bookings', exact: true })
    .click();
  const apply = page.getByRole('button', {
    name: 'Apply filters',
    exact: true,
  });
  const table = page.getByRole('table', {
    name: 'Booking directory',
    exact: true,
  });
  const searchbox = page.getByRole('searchbox');
  await page.getByLabel('Customer reference', { exact: true }).fill(client.id);
  await page.getByLabel('Barber reference', { exact: true }).fill(barber.id);
  await page.getByLabel('Created from (Sydney)').fill(day);
  await page.getByLabel('Created through (Sydney)').fill(day);

  const request = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/bookings',
  );
  const gate = Promise.withResolvers();
  await page.route(origin + '/bookings', async (route) => {
    if (route.request().method() === 'POST') await gate.promise;
    await route.continue();
  });
  await apply.click();
  try {
    await page.getByRole('status').getByText('Loading bookings…').waitFor();
    await screenshot('loading');
  } finally {
    gate.resolve();
  }
  assert.match((await request).headers()['cache-control'], /no-store/);
  await page.unroute(origin + '/bookings');
  assert.ok(!page.url().includes(client.id));
  await table
    .getByRole('link', { name: pending.booking, exact: true })
    .waitFor();
  assert.equal(await table.getByRole('row').count(), 21);
  await screenshot('directory');
  await page.getByRole('button', { name: 'Next page' }).click();
  await page.getByRole('button', { name: 'First page' }).waitFor();
  assert.equal(await table.getByRole('row').count(), 3);

  await page.getByRole('button', { name: 'Awaiting payment' }).click();
  await table
    .getByRole('link', { name: pending.booking, exact: true })
    .waitFor();
  assert.equal(
    await page.getByLabel('Status', { exact: true }).inputValue(),
    'accepted_pending_payment',
  );
  assert.equal(await table.getByRole('row').count(), 2);
  await table.getByRole('link', { name: pending.booking, exact: true }).click();
  const sections = page.getByRole('navigation', {
    name: 'Booking record sections',
  });
  await sections.getByRole('link', { name: 'Payments', exact: true }).click();
  await page
    .getByRole('table', { name: 'Payments', exact: true })
    .getByText(payment.stripePaymentIntentId, { exact: true })
    .waitFor();
  await screenshot('payment');
  await page.getByRole('link', { name: 'All bookings', exact: true }).click();
  await searchbox.fill(auto.request);
  await apply.click();
  await table.getByRole('link', { name: auto.booking, exact: true }).click();
  await page.getByRole('link', { name: 'Next page' }).click();
  const timeline = page.getByRole('table', {
    name: 'Status history',
    exact: true,
  });
  await timeline.getByText('System', { exact: true }).waitFor();
  await timeline.getByText('Barber', { exact: true }).waitFor();
  await timeline.screenshot({ path: resolve(evidence, 'history.png') });

  await page.goto(
    origin + '/bookings/' + cancelled.booking + '?section=disputes',
  );
  await page
    .getByRole('table', { name: 'Disputes', exact: true })
    .getByText('Service not delivered', { exact: true })
    .waitFor();
  assert.equal(
    await page.getByText('hidden-written-dispute-description').count(),
    0,
  );
  await sections.getByRole('link', { name: 'Refunds', exact: true }).click();
  await page
    .getByRole('table', { name: 'Refunds', exact: true })
    .getByText('A$33.78')
    .waitFor();
  await screenshot('refund');
  assert.equal(
    await page
      .getByRole('button', { name: /override|issue refund|edit|save/i })
      .count(),
    0,
  );
  await page.goto(origin + '/bookings/' + auto.booking + '?section=unknown');
  await page.getByRole('alert').getByText('Invalid booking page').waitFor();
  await screenshot('error');
  await page.getByRole('link', { name: 'All bookings', exact: true }).click();
  await searchbox.fill(randomUUID());
  await apply.click();
  await page.getByRole('heading', { name: 'No bookings found' }).waitFor();
  await screenshot('empty');

  const browserAudits = readAudits().slice(expectedAudit.length);
  assert.equal(
    browserAudits.filter((row) => row.action === directoryAudit.action).length,
    8,
  );
  assertRawBody(
    browserAudits
      .filter((row) => row.action === 'admin.booking_viewed')
      .map((row) => row.metadata.section),
    ['history', 'payments', 'history', 'history', 'disputes', 'refunds'],
    'Audited browser sections',
  );
  console.log(
    'Admin bookings passed: Sydney DST boundaries, stuck-payment filters, exact references, bounded pages, actual worker attribution, safe reconciliation and browser states.',
  );
}
