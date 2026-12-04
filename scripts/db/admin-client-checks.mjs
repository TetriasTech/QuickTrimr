import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  adminListClientsResponseSchema,
  adminReadClientDetailResponseSchema,
} from '../../packages/validation/src/contracts/index.ts';

import { assertRawBody } from './api-test-helpers.mjs';

export async function assertClientReadsDenied(customerRpc, token, clientId) {
  for (const [operation, input] of [
    ['admin_list_clients', {}],
    ['admin_read_client_detail', { p_client_id: clientId }],
  ]) {
    const result = await customerRpc(operation, token, input);
    assert.ok(
      [401, 403].includes(result.status),
      'Customer RPC denied access.',
    );
    assertRawBody(
      Object.keys(result.body).sort(),
      ['code', 'details', 'hint', 'message'],
      'Denial fields',
    );
    assert.ok(
      result.body.details === null && result.body.hint === null,
      'Denial contains no customer data.',
    );
  }
}

function seedHistory(localSql, clientId, barberId, marker) {
  return JSON.parse(
    localSql(
      String.raw`
      begin;
      insert into public.barber_profiles (id) values (:'barber'::uuid);
      insert into public.client_profiles (id, display_name, mobile)
      values (:'client'::uuid, :'marker' || ' %_ Customer', '+61491570000');
      update public.profiles set onboarding_completed_at = now() where id = :'client'::uuid;

      create temporary table other_customers (id uuid default gen_random_uuid()) on commit drop;
      insert into other_customers (id) select gen_random_uuid() from generate_series(1, 21);
      insert into auth.users (id, email)
      select id, id || '@example.invalid' from other_customers;
      insert into public.profiles (id, role, verification_status, onboarding_completed_at)
      select id, 'client', 'not_started', now() from other_customers;
      insert into public.client_profiles (id, display_name)
      select id, :'marker' || ' Another Customer' from other_customers;

      create temporary table accounts on commit drop as
      select id, gen_random_uuid() as request_id, gen_random_uuid() as booking_id
      from (select :'client'::uuid as id union all select min(id::text)::uuid from other_customers) s;
      insert into public.client_addresses (client_id, label, line1, unit, suburb, state, postcode, access_notes, location, archived_at)
      select id, 'Synthetic address', 'Example Street', 'Unit QA', 'Example Suburb', 'NSW', '2000',
        'qa-private-access-note', extensions.st_makepoint(151, -33)::extensions.geography,
        case when item = 1 then now() end
      from accounts cross join generate_series(1, 21) item;
      insert into public.booking_requests (id, client_id, barber_id, booking_type, status)
      select request_id, id, :'barber'::uuid, 'scheduled', 'accepted' from accounts;
      insert into public.bookings (
        id, request_id, client_id, barber_id, booking_type, status, service_price_cents,
        commission_pct_snapshot, gross_cents, commission_cents, barber_net_cents
      )
      select booking_id, request_id, id, :'barber'::uuid, 'scheduled', 'completed',
        4500, 20, 4500, 900, 3600 from accounts;
      insert into public.payments (booking_id, status, gross_cents, refunded_cents, stripe_payment_intent_id)
      select booking_id, 'partially_refunded', 4500, 1000, 'pi_qa_' || booking_id from accounts;
      insert into public.disputes (booking_id, status, reason_category, description)
      select booking_id, 'resolved_partial_refund', 'qa-reason', 'qa-private-dispute-text' from accounts;
      insert into public.reviews (booking_id, barber_id, rating, text, visible)
      select booking_id, :'barber'::uuid, 4.5, 'qa-private-review-text', false from accounts;
      with request_only as (
        insert into public.booking_requests (client_id, barber_id, booking_type, status)
        values (:'client'::uuid, :'barber'::uuid, 'scheduled', 'pending') returning id
      )
      insert into public.payments (booking_request_id, status, gross_cents, refunded_cents, commission_cents, barber_net_cents)
      select id, 'requires_authorisation', 4500, 0, 900, 3600 from request_only;

      select jsonb_build_object(
        'booking', booking_id,
        'addresses', (select jsonb_agg(id order by created_at desc, id desc) from public.client_addresses where client_id = a.id),
        'payments', (select jsonb_agg(p.id order by p.created_at desc, p.id desc) from public.payments p
          left join public.booking_requests r on r.id = p.booking_request_id
          where p.booking_id = a.booking_id or (p.booking_id is null and r.client_id = a.id)),
        'dispute', (select id from public.disputes where booking_id = a.booking_id),
        'review', (select id from public.reviews where booking_id = a.booking_id)
      ) from accounts a where id = :'client'::uuid;
      commit;
    `,
      [
        '-v',
        `client=${clientId}`,
        '-v',
        `barber=${barberId}`,
        '-v',
        `marker=${marker}`,
      ],
    ),
  );
}

export async function verifyAdminClients({
  page,
  customerRpc,
  token,
  localSql,
  client,
  barber,
  admin,
}) {
  const marker = `QA-${randomUUID().slice(0, 8)}`;
  const history = seedHistory(localSql, client.id, barber.id, marker);
  const origin = new URL(page.url()).origin;
  const list = (input = {}) => customerRpc('admin_list_clients', token, input);
  const detail = (section, cursor = {}) =>
    customerRpc('admin_read_client_detail', token, {
      p_client_id: client.id,
      p_section: section,
      ...cursor,
    });
  const read = async (result, schema) => {
    const response = await result;
    assert.equal(response.status, 200, 'Authorized customer read succeeds.');
    const parsed = schema.safeParse(response.body);
    assert.ok(
      parsed.success,
      'Raw body matches the strict allowlisted projection.',
    );
    return parsed.data;
  };
  const cursorArgs = (cursor) => ({
    p_after_at: cursor.createdAt,
    p_after_id: cursor.reference,
  });
  let directoryReads = 0;
  const sectionReads = [];
  const readList = async (params) => {
    const data = await read(list(params), adminListClientsResponseSchema);
    directoryReads++;
    return data;
  };
  const readDetail = async (section, cursor) => {
    const data = await read(
      detail(section, cursor),
      adminReadClientDetailResponseSchema,
    );
    sectionReads.push(section);
    return data;
  };

  const first = await readList({
    p_search: ` ${marker.toLowerCase()} `,
    p_setup: 'complete',
  });
  assert.equal(first.rows.length, 20, 'Config bounds the first page.');
  assert.ok(
    first.rows.every(
      (row) => row.displayName?.startsWith(marker) && row.onboardingComplete,
    ),
  );
  const second = await readList({
    p_search: marker,
    p_setup: 'complete',
    ...cursorArgs(first.nextCursor),
  });
  assert.equal(second.rows.length, 2);
  assert.equal(second.nextCursor, null);
  assert.equal(
    new Set([...first.rows, ...second.rows].map(({ reference }) => reference))
      .size,
    22,
  );
  const literal = await readList({ p_search: marker + ' %_' });
  assertRawBody(
    literal.rows.map((row) => row.reference),
    [client.id],
    'Wildcard characters are literal',
  );
  const exact = await readList({ p_search: client.id.toUpperCase() });
  assertRawBody(
    exact.rows.map((row) => row.reference),
    [client.id],
    'Exact reference matches',
  );
  assert.equal(
    (await readList({ p_search: marker, p_setup: 'incomplete' })).rows.length,
    0,
  );
  assert.equal((await readList({ p_search: client.email })).rows.length, 0);
  assert.equal((await readList({ p_search: 'x'.repeat(254) })).rows.length, 0);

  const address = await readDetail('addresses');
  assert.equal(address.profile.email, client.email);
  assert.equal(address.profile.mobile, '+61491570000');
  assertRawBody(
    address.rows.map(({ reference }) => reference),
    history.addresses.slice(0, 20),
    'Only selected customer address references in descending cursor order',
  );
  const more = await readDetail('addresses', cursorArgs(address.nextCursor));
  assertRawBody(
    more.rows.map(({ reference }) => reference),
    history.addresses.slice(20),
    'Only the final address on the next page',
  );
  assert.ok([...address.rows, ...more.rows].some((row) => row.archived));
  for (const section of ['bookings', 'payments', 'disputes', 'reviews']) {
    const data = await readDetail(section);
    assertRawBody(
      data.rows.map(({ reference }) => reference),
      {
        bookings: [history.booking],
        payments: history.payments,
        disputes: [history.dispute],
        reviews: [history.review],
      }[section],
      'History belongs to selected customer',
    );
    if (section === 'payments')
      assert.ok(
        data.rows.some(
          ({ grossCents, refundedCents }) =>
            grossCents === 4500 && refundedCents === 1000,
        ),
      );
    if (section === 'reviews')
      assert.ok(
        data.rows.some(({ rating, visible }) => rating === 4.5 && !visible),
      );
  }

  const invalid = await Promise.all([
    list({ p_search: 'x'.repeat(255) }),
    list({ p_setup: 'invalid' }),
    list({ p_after_id: client.id }),
    detail('invalid'),
    detail('addresses', { p_after_at: 'infinity', p_after_id: client.id }),
    customerRpc('admin_read_client_detail', token, { p_client_id: barber.id }),
    customerRpc('admin_read_client_detail', token, {
      p_client_id: randomUUID(),
    }),
  ]);
  assertRawBody(
    invalid.map(({ status }) => status),
    [422, 422, 422, 422, 422, 404, 404],
    'Invalid inputs and missing customer errors',
  );
  assert.ok(
    invalid.every(
      ({ body }) => body.profile === undefined && body.rows === undefined,
    ),
  );

  const readAudit = () =>
    JSON.parse(
      localSql(
        `
    select coalesce(jsonb_agg(jsonb_build_object(
      'actor', actor_id, 'role', actor_role, 'action', action, 'entityType', entity_type,
      'entityId', entity_id, 'metadata', metadata,
      'old', previous_value, 'new', new_value, 'reason', reason
    ) order by created_at, id), '[]'::jsonb)
    from public.audit_logs where actor_id = :'admin'::uuid and entity_type in ('client_directory', 'client_profile');
  `,
        ['-v', `admin=${admin.id}`],
      ),
    );
  const audit = readAudit();
  const common = {
    actor: admin.id,
    role: 'admin',
    old: null,
    new: null,
    reason: null,
  };
  assertRawBody(
    audit,
    [
      ...Array.from({ length: directoryReads }, () => ({
        ...common,
        action: 'admin.clients_listed',
        entityType: 'client_directory',
        entityId: admin.id,
        metadata: null,
      })),
      ...sectionReads.map((section) => ({
        ...common,
        action: 'admin.client_viewed',
        entityType: 'client_profile',
        entityId: client.id,
        metadata: { section },
      })),
    ],
    'One append-only minimal audit per successful RPC',
  );

  const evidence = resolve(
    import.meta.dirname,
    '../../docs/qa/evidence/P5-T02',
  );
  await mkdir(evidence, { recursive: true });
  await page.getByRole('link', { name: 'Clients', exact: true }).click();
  await page.getByRole('heading', { name: 'Customers', exact: true }).waitFor();
  const search = page.getByRole('searchbox');
  const searchButton = page.getByRole('button', {
    name: 'Search',
    exact: true,
  });
  await search.fill(marker);
  await page.getByLabel('Setup', { exact: true }).selectOption('complete');
  const posted = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/clients',
  );
  const gate = Promise.withResolvers();
  await page.route(origin + '/clients', async (route) => {
    if (route.request().method() === 'POST') await gate.promise;
    await route.continue();
  });
  await searchButton.click();
  try {
    await page.getByRole('status').getByText('Loading customers…').waitFor();
    await page
      .locator('main')
      .screenshot({ path: resolve(evidence, 'loading.png') });
  } finally {
    gate.resolve();
  }
  const searchResponse = await posted;
  await page.unroute(origin + '/clients');
  assert.ok(!page.url().includes(marker), 'Search is absent from the URL.');
  assert.match(searchResponse.headers()['cache-control'], /no-store/);
  await page
    .getByText(marker + ' Another Customer', { exact: false })
    .first()
    .waitFor();
  const table = page.getByRole('table', { name: 'Customer directory' });
  assert.equal(await table.getByRole('row').count(), 21);
  assert.equal(
    await page.getByLabel('Setup', { exact: true }).inputValue(),
    'complete',
  );
  await page.getByLabel('Setup', { exact: true }).selectOption('incomplete');
  await searchButton.click();
  await page.getByRole('heading', { name: 'No customers found' }).waitFor();
  assert.equal(
    await page.getByLabel('Setup', { exact: true }).inputValue(),
    'incomplete',
  );
  await page.getByLabel('Setup', { exact: true }).selectOption('complete');
  await searchButton.click();
  await table.waitFor();
  await page
    .locator('main')
    .screenshot({ path: resolve(evidence, 'directory.png') });
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await page.getByRole('button', { name: 'First page', exact: true }).waitFor();
  assert.equal(await table.getByRole('row').count(), 3);
  await search.fill(marker + ' unavailable');
  await searchButton.click();
  await page.getByRole('heading', { name: 'No customers found' }).waitFor();
  await page
    .locator('main')
    .screenshot({ path: resolve(evidence, 'empty.png') });

  await search.fill(client.id);
  await searchButton.click();
  await table.getByRole('link', { name: new RegExp(marker) }).click();
  await page.getByRole('heading', { name: 'Customer history' }).waitFor();
  assert.equal(new URL(page.url()).pathname, '/clients/' + client.id);
  await page.getByRole('table', { name: 'Addresses' }).waitFor();
  await page.getByRole('link', { name: 'Next page', exact: true }).click();
  await page.getByRole('link', { name: 'First page', exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole('table', { name: 'Addresses' })
      .getByRole('row')
      .count(),
    2,
  );
  for (const section of ['Bookings', 'Payments', 'Disputes', 'Reviews']) {
    await page
      .getByRole('navigation', { name: 'Customer history sections' })
      .getByRole('link', { name: section, exact: true })
      .click();
    await page.getByRole('table', { name: section, exact: true }).waitFor();
  }
  // Capture only the history region to keep contact fields out of PR evidence.
  await page
    .locator('#customer-history')
    .screenshot({ path: resolve(evidence, 'detail.png') });

  await page.goto(origin + '/clients/' + client.id + '?section=invalid');
  await page.getByRole('alert').getByText('Invalid customer page').waitFor();
  await page
    .locator('main')
    .screenshot({ path: resolve(evidence, 'error.png') });
  const browserAudit = readAudit().slice(audit.length);
  assert.equal(
    browserAudit.filter((entry) => entry.action === 'admin.clients_listed')
      .length,
    7,
  );
  assertRawBody(
    browserAudit
      .filter((entry) => entry.action === 'admin.client_viewed')
      .map((entry) => entry.metadata.section),
    ['addresses', 'addresses', 'bookings', 'payments', 'disputes', 'reviews'],
    'Section navigation writes audit entries',
  );
  console.log(
    'Admin customers passed: search and setup filtering, stable bounded pages, five scoped projections, rejected input, exact safe audits and browser states.',
  );
}
