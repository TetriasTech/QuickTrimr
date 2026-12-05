import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  adminListBarbersResponseSchema,
  adminReadBarberDetailResponseSchema,
} from '../../packages/validation/src/contracts/index.ts';

import { assertRawBody } from './api-test-helpers.mjs';

export async function assertBarberReadsDenied(rpc, token, barberId) {
  for (const [operation, input] of [
    ['admin_list_barbers', {}],
    ['admin_read_barber_detail', { p_barber_id: barberId }],
  ]) {
    const result = await rpc(operation, token, input);
    assert.ok([401, 403].includes(result.status), 'Barber RPC denied access.');
    assertRawBody(
      Object.keys(result.body).sort(),
      ['code', 'details', 'hint', 'message'],
      'Denial fields',
    );
    assert.ok(
      result.body.details === null && result.body.hint === null,
      'Denial includes no barber data.',
    );
  }
}

export async function verifyAdminBarbers({
  page,
  rpc,
  token,
  localSql,
  client,
  barber,
  admin,
  serviceToken,
}) {
  const marker = 'QA-' + randomUUID().slice(0, 8);
  const fixtureParameters = [
    '-v',
    'client=' + client.id,
    '-v',
    'barber=' + barber.id,
    '-v',
    'marker=' + marker,
    '-v',
    'admin=' + admin.id,
  ];
  const fixtureSql = await readFile(
    new URL('./fixtures/admin-barbers.sql', import.meta.url),
    'utf8',
  );
  const fixture = JSON.parse(localSql(fixtureSql, fixtureParameters));
  const list = (input = {}) => rpc('admin_list_barbers', token, input);
  const detail = (section, cursor = {}, barberId = barber.id) =>
    rpc('admin_read_barber_detail', token, {
      p_barber_id: barberId,
      p_section: section,
      ...cursor,
    });

  const read = async (result, schema) => {
    const response = await result;
    assert.equal(response.status, 200, 'Allowed barber read succeeds.');
    const parsed = schema.safeParse(response.body);
    assert.ok(parsed.success, 'Raw projection matches its strict allowlist.');
    return parsed.data;
  };
  const directoryAudit = {
    action: 'admin.barbers_listed',
    entity: admin.id,
    metadata: null,
  };
  const expectedAudit = [];
  const readList = async (input) => {
    const data = await read(list(input), adminListBarbersResponseSchema);
    expectedAudit.push(directoryAudit);
    return data;
  };
  const readDetail = async (section, cursor, barberId = barber.id) => {
    const data = await read(
      detail(section, cursor, barberId),
      adminReadBarberDetailResponseSchema,
    );
    expectedAudit.push({
      action: 'admin.barber_viewed',
      entity: barberId,
      metadata: { section },
    });
    return data;
  };
  const cursorArgs = (cursor) => ({
    p_after_at: cursor.createdAt,
    p_after_id: cursor.reference,
  });
  const refs = (data) => data.rows.map((row) => row.reference);
  async function assertDiscoveryParity(summary) {
    for (const [type, mode] of [
      ['available_now', summary.availableNow],
      ['scheduled', summary.scheduled],
    ]) {
      const result = await rpc('browse_discover_barbers', serviceToken, {
        p_client_id: client.id,
        p_address_id: fixture.address,
        p_service_category_id: null,
        p_query: marker,
        p_booking_type: type,
      });
      assert.equal(result.status, 200, 'Run customer discovery in ' + type);
      assert.equal(
        result.body.nearby.some((row) => row.result.barberId === barber.id),
        mode.blockers.length === 0,
        'Admin eligibility agrees with customer discovery in ' + type,
      );
    }
  }

  const first = await readList({
    p_search: ' ' + marker.toLowerCase() + ' ',
    p_verification: 'verified',
  });
  assert.equal(first.rows.length, 20);
  const second = await readList({
    p_search: marker,
    p_verification: 'verified',
    ...cursorArgs(first.nextCursor),
  });
  assert.equal(second.rows.length, 2);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...refs(first), ...refs(second)]).size, 22);
  assertRawBody(
    refs(await readList({ p_search: marker + ' %_' })),
    [barber.id],
    'Literal prefix',
  );
  assertRawBody(
    refs(
      await readList({
        p_search: barber.id.toUpperCase(),
        p_reliability: 'restricted',
      }),
    ),
    [barber.id],
    'Reference and current standing filter',
  );
  assert.equal(
    (await readList({ p_search: fixture.other, p_reliability: 'restricted' }))
      .rows.length,
    0,
  );
  assertRawBody(
    refs(
      await readList({
        p_search: fixture.other,
        p_reliability: 'good_standing',
      }),
    ),
    [fixture.other],
    'Expired standing recomputed',
  );
  assert.equal(
    (await readList({ p_search: marker, p_verification: 'pending' })).rows
      .length,
    0,
  );
  assert.equal((await readList({ p_search: barber.email })).rows.length, 0);
  assert.equal((await readList({ p_search: 'x'.repeat(254) })).rows.length, 0);

  const firstHistory = await readDetail('reliability');
  assert.equal(firstHistory.standing.offenceCount, 4);
  assert.ok(
    firstHistory.standing.reviewEligible &&
      !firstHistory.standing.requiresHumanReinstatement,
  );
  assert.equal(firstHistory.standing.automaticLevel, 'restricted');
  assert.equal(firstHistory.standing.level, 'restricted');
  assert.ok(firstHistory.standing.cooldownUntil);
  assertRawBody(
    firstHistory.connect.requirements,
    { actionDue: [], underReview: ['identity'] },
    'Allowlisted requirements',
  );
  assert.ok(firstHistory.connect.requirementsCheckedAt);
  assertRawBody(
    firstHistory.discoverability,
    {
      availableNow: { blockers: ['available_now_cooldown'], demoted: false },
      scheduled: { blockers: [], demoted: true },
    },
    'Cooldown is separate from both-mode demotion',
  );
  await assertDiscoveryParity(firstHistory.discoverability);
  const nextHistory = await readDetail(
    'reliability',
    cursorArgs(firstHistory.nextCursor),
  );
  assertRawBody(
    [...refs(firstHistory), ...refs(nextHistory)],
    fixture.history,
    'Full history oldest first with stable tie-break',
  );
  assert.equal(nextHistory.nextCursor, null);
  assertRawBody(
    [...firstHistory.rows, ...nextHistory.rows]
      .filter((event) => event.offence)
      .map((event) => event.previousLevel),
    ['good_standing', 'watch', 'limited', 'restricted'],
    'Recorded events show the actual level before each sequential cancellation',
  );
  assert.ok(
    nextHistory.rows.every(
      (event) =>
        event.offence && event.policy?.thresholds.suspensionReview === 4,
    ),
  );

  const lonely = await readDetail('services', {}, fixture.other);
  for (const reason of [
    'connect_incomplete',
    'no_eligible_services',
    'public_profile_incomplete',
  ]) {
    assert.ok(lonely.discoverability.availableNow.blockers.includes(reason));
    assert.ok(lonely.discoverability.scheduled.blockers.includes(reason));
  }
  assert.ok(
    lonely.discoverability.availableNow.blockers.includes('no_live_session'),
  );
  assert.ok(
    lonely.discoverability.scheduled.blockers.includes(
      'scheduled_area_missing',
    ),
  );
  assert.equal(lonely.connect.requirements, null);

  for (const [section, count] of Object.entries({
    services: 2,
    sessions: 1,
    bookings: 4,
    earnings: 1,
    payouts: 1,
  })) {
    const data = await readDetail(section);
    assert.equal(data.rows.length, count, 'Barber-scoped ' + section);
    if (section === 'services')
      assert.ok(
        data.rows.some((row) => row.archived && row.priceCents === 4500),
      );
    if (section === 'earnings' || section === 'payouts')
      assert.equal(data.rows[0].netCents, 3600);
  }
  localSql(
    `update public.barber_reliability_state
    set cooldown_until = clock_timestamp() - interval '1 second', next_recovery_at = clock_timestamp() - interval '1 second'
    where id = :'barber'::uuid;`,
    fixtureParameters,
  );
  const afterCooldown = await readDetail('services');
  assert.ok(
    afterCooldown.discoverability.availableNow.demoted &&
      afterCooldown.discoverability.scheduled.demoted,
  );
  assert.equal(afterCooldown.standing.cooldownUntil, null);
  assert.equal(afterCooldown.standing.automaticLevel, 'restricted');
  await assertDiscoveryParity(afterCooldown.discoverability);

  const invalid = await Promise.all([
    list({ p_search: 'x'.repeat(255) }),
    list({ p_verification: 'unknown' }),
    list({ p_reliability: 'unknown' }),
    list({ p_after_id: barber.id }),
    detail('unknown'),
    detail('services', {}, client.id),
  ]);
  assertRawBody(
    invalid.map((entry) => entry.status),
    [422, 422, 422, 422, 422, 404],
    'Safe invalid input rejection',
  );
  assert.ok(
    invalid.every(
      ({ body }) => body.profile === undefined && body.rows === undefined,
    ),
  );

  const audit = () =>
    JSON.parse(
      localSql(
        `
    select coalesce(jsonb_agg(jsonb_build_object(
      'action', action, 'entity', entity_id, 'metadata', metadata
    ) order by created_at, id), '[]'::jsonb)
    from public.audit_logs where actor_id = :'admin'::uuid and actor_role = 'admin'
      and entity_type in ('barber_directory', 'barber_profile')
      and previous_value is null and new_value is null and reason is null;
  `,
        fixtureParameters,
      ),
    );
  assertRawBody(
    audit(),
    expectedAudit,
    'Only successful reads append safe audit records',
  );

  const evidence = resolve(
    import.meta.dirname,
    '../../docs/qa/evidence/P5-T03',
  );
  await mkdir(evidence, { recursive: true });
  await page.getByRole('link', { name: 'Barbers', exact: true }).click();
  const origin = new URL(page.url()).origin;
  const search = page.getByRole('searchbox');
  const searchButton = page.getByRole('button', {
    name: 'Search',
    exact: true,
  });
  const table = page.getByRole('table', { name: 'Barber directory' });
  await search.fill(marker);
  await page
    .getByLabel('Verification', { exact: true })
    .selectOption('verified');
  const posted = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/barbers',
  );
  const gate = Promise.withResolvers();
  await page.route(origin + '/barbers', async (route) => {
    if (route.request().method() === 'POST') await gate.promise;
    await route.continue();
  });
  await searchButton.click();
  try {
    await page.getByRole('status').getByText('Loading barbers…').waitFor();
    await page
      .locator('main')
      .screenshot({ path: resolve(evidence, 'loading.png') });
  } finally {
    gate.resolve();
  }
  assert.match((await posted).headers()['cache-control'], /no-store/);
  await page.unroute(origin + '/barbers');
  assert.ok(!page.url().includes(marker));
  await table
    .getByText(marker + ' Directory', { exact: false })
    .first()
    .waitFor();
  assert.equal(await table.getByRole('row').count(), 21);
  await page
    .locator('main')
    .screenshot({ path: resolve(evidence, 'directory.png') });
  await page.getByRole('button', { name: 'Next page' }).click();
  await page.getByRole('button', { name: 'First page' }).waitFor();
  assert.equal(await table.getByRole('row').count(), 3);

  await page
    .getByLabel('Reliability', { exact: true })
    .selectOption('restricted');
  await searchButton.click();
  await table
    .getByRole('link', { name: new RegExp(marker + ' %_ Barber') })
    .waitFor();
  assert.equal(await table.getByRole('row').count(), 2);
  for (const [label, value] of [
    ['Verification', 'verified'],
    ['Reliability', 'restricted'],
  ]) {
    assert.equal(
      await page.getByLabel(label, { exact: true }).inputValue(),
      value,
    );
  }
  await search.fill(marker + ' Unknown');
  await searchButton.click();
  await page.getByRole('heading', { name: 'No barbers found' }).waitFor();
  await page
    .locator('main')
    .screenshot({ path: resolve(evidence, 'empty.png') });

  await search.fill(barber.id);
  await searchButton.click();
  await table.getByRole('link', { name: new RegExp(marker) }).click();
  await page.getByRole('heading', { name: 'Discoverability' }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/barbers/' + barber.id);
  await page
    .getByText('Identity verification · Awaiting Stripe review', {
      exact: true,
    })
    .waitFor();
  await page
    .locator('main')
    .screenshot({ path: resolve(evidence, 'detail.png') });
  const historyNav = page.getByRole('navigation', {
    name: 'Barber history sections',
  });
  for (const section of [
    'Bookings',
    'Available Now sessions',
    'Earnings',
    'Payouts',
    'Reliability events',
  ]) {
    await historyNav.getByRole('link', { name: section, exact: true }).click();
    await page.getByRole('table', { name: section, exact: true }).waitFor();
  }
  await page.getByRole('link', { name: 'Next page', exact: true }).click();
  await page.getByRole('link', { name: 'First page', exact: true }).waitFor();
  const eventTable = page.getByRole('table', { name: 'Reliability events' });
  assert.equal(await eventTable.getByRole('row').count(), 4);
  await eventTable
    .getByText('Recorded evidence', { exact: true })
    .first()
    .click();
  await eventTable
    .getByText('Suspension review threshold', { exact: true })
    .first()
    .waitFor();
  await page
    .locator('#barber-history')
    .screenshot({ path: resolve(evidence, 'history.png') });
  assert.equal(
    await page
      .getByRole('button', { name: /edit|save|suspend|override/i })
      .count(),
    0,
  );

  await page.goto(origin + '/barbers/' + barber.id + '?section=unknown');
  await page.getByRole('alert').getByText('Invalid barber page').waitFor();
  await page
    .locator('main')
    .screenshot({ path: resolve(evidence, 'error.png') });
  const browserAudit = audit().slice(expectedAudit.length);
  assert.equal(
    browserAudit.filter((row) => row.action === directoryAudit.action).length,
    6,
  );
  assertRawBody(
    browserAudit
      .filter((row) => row.action === 'admin.barber_viewed')
      .map((row) => row.metadata.section),
    [
      'services',
      'bookings',
      'sessions',
      'earnings',
      'payouts',
      'reliability',
      'reliability',
    ],
    'Browser navigation audited',
  );

  const suspended = await rpc('apply_barber_reliability_admin', serviceToken, {
    p_admin: admin.id,
    p_barber: barber.id,
    p_to_level: 'suspended',
    p_reason: 'Synthetic verified review',
    p_correction: null,
  });
  assert.equal(
    suspended.status,
    200,
    'Existing admin engine approved the fixture suspension.',
  );
  const afterReview = await readDetail('services');
  assert.equal(afterReview.standing.automaticLevel, 'restricted');
  assert.equal(afterReview.standing.overrideLevel, 'suspended');
  assert.ok(afterReview.standing.requiresHumanReinstatement);
  for (const mode of Object.values(afterReview.discoverability)) {
    assert.ok(mode.blockers.includes('barber_suspended') && !mode.demoted);
  }
  await assertDiscoveryParity(afterReview.discoverability);
  console.log(
    'Admin barbers passed: scoped directory, both booking types, cooldown/review/suspension, six histories, safe audits and browser states.',
  );
}
