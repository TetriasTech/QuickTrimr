import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

import {
  adminCategoryDetailSchema,
  adminCategoryImpactSchema,
  adminCategoryListSchema,
} from '../../packages/validation/src/contracts/admin-service-categories.ts';

import { assertRawBody } from './api-test-helpers.mjs';

export async function assertCategoryReadsDenied(rpc, token, id) {
  for (const [name, body] of [
    ['admin_list_service_categories', { p_archived: true }],
    ['admin_get_service_category', { p_id: id }],
    ['admin_service_category_impact', { p_id: id }],
  ]) {
    const result = await rpc(name, token, body);
    assert.ok([401, 403].includes(result.status), name);
    assertRawBody(
      Object.keys(result.body).sort(),
      ['code', 'details', 'hint', 'message'],
      name,
    );
    assert.equal(result.body.details ?? null, null);
  }
}

export async function assertCategoryWritesDenied(edge, token, expected) {
  for (const operation of ['create', 'update', 'archive']) {
    const result = await edge(operation, token, '{');
    assert.equal(result.status, expected, operation);
    if (expected === 403)
      assertRawBody(result.body, { error: 'forbidden' }, operation);
    else
      assert.ok(
        Object.keys(result.body).every((key) =>
          ['code', 'error', 'message', 'msg'].includes(key),
        ),
      );
  }
}

export async function verifyCategoryDashboard({
  page,
  rpc,
  edge,
  token,
  localSql,
  barber,
  admin,
  newBarber,
}) {
  const origin = 'http://127.0.0.1:3102';
  const route = origin + '/service-categories';
  const suffix = randomUUID();
  const name = 'QA Signature Finish ' + suffix.slice(0, 8);
  const slug = 'qa-signature-finish-' + suffix;
  const evidence = resolve('docs/qa/evidence/P5-T11');
  await mkdir(evidence, { recursive: true });
  const screenshot = (file) =>
    page.locator('main').screenshot({ path: resolve(evidence, file + '.png') });
  const list = async (input = {}) => {
    const response = await rpc('admin_list_service_categories', token, input);
    assert.equal(response.status, 200, response.body.message);
    return adminCategoryListSchema.parse(response.body);
  };
  const detail = async (id, after) => {
    const response = await rpc('admin_get_service_category', token, {
      p_id: id,
      ...(after ? { p_after: after } : {}),
    });
    assert.equal(response.status, 200, response.body.message);
    return adminCategoryDetailSchema.parse(response.body);
  };
  const impact = async (id, bounds = {}) => {
    const response = await rpc('admin_service_category_impact', token, {
      p_id: id,
      ...bounds,
    });
    assert.equal(response.status, 200, response.body.message);
    return adminCategoryImpactSchema.parse(response.body);
  };
  const seed = JSON.parse(
    localSql(
      `
    with seeded as (
      insert into public.service_categories (slug, display_name, description, display_order, min_price_cents, max_price_cents)
      select '000-qa-' || :'suffix' || '-' || lpad(n::text, 2, '0'), 'QA category ' || n, '', 0, 1000, 10000
      from generate_series(1, 22) n returning id
    ) select jsonb_agg(id) from seeded;
  `,
      ['-v', 'suffix=' + suffix],
    ),
  );
  let categoryId;
  try {
    const first = await list();
    assert.equal(first.rows.length, 20);
    assert.ok(first.nextCursor);
    const next = await list({ p_after: first.nextCursor });
    assert.ok(next.rows.length > 0);
    assert.equal(
      new Set([...first.rows, ...next.rows].map((r) => r.id)).size,
      first.rows.length + next.rows.length,
    );
    assert.equal(
      (
        await rpc('admin_list_service_categories', token, {
          p_archived: true,
          p_after: first.nextCursor,
        })
      ).status,
      422,
    );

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
        'begin; lock table public.service_categories in access exclusive mode; select 1;\n',
      );
      assert.equal((await rows[Symbol.asyncIterator]().next()).value, '1');
      opening = page.goto(route, { waitUntil: 'commit' });
      const loading = page.getByText('Loading service categories…', {
        exact: true,
      });
      await loading.waitFor({ timeout: 6000 });
      await loading.screenshot({ path: resolve(evidence, 'loading.png') });
    } finally {
      block.stdin.end('rollback;\n');
      await released;
      rows.close();
      await opening;
    }
    await page
      .getByRole('table', { name: 'Service categories', exact: true })
      .waitFor();
    await page.getByRole('link', { name: 'Next page', exact: true }).click();
    await page.getByRole('link', { name: 'First page', exact: true }).waitFor();
    await page.goto(route + '/' + seed[0]);
    await page.getByText('No category changes recorded').waitFor();
    await screenshot('empty');
    await page.goto(route + '?after=' + randomUUID());
    await page.getByText('Could not load service categories').waitFor();
    await screenshot('error');
    console.log(
      'PASS Categories are paged server-side, cursor scope is enforced, and Chromium renders loading, empty and error states',
    );

    await page.getByRole('link', { name: 'New category', exact: true }).click();
    const field = (label) => page.getByLabel(label, { exact: true });
    await field('Slug').fill(slug);
    await field('Display name').fill(name);
    await field('Description').fill(
      'Synthetic service for dashboard verification',
    );
    await field('Display order').fill('3');
    await field('Minimum price (AUD cents)').fill('2000');
    await field('Maximum price (AUD cents)').fill('1999');
    await page
      .getByRole('button', { name: 'Create category', exact: true })
      .click();
    await page
      .getByText('Must exceed minimum price', { exact: true })
      .waitFor();
    await field('Maximum price (AUD cents)').fill('15000');
    await page
      .getByRole('button', { name: 'Create category', exact: true })
      .click();
    await page.waitForURL(/\/service-categories\/[\da-f-]{36}$/);
    categoryId = page.url().split('/').at(-1);
    await page.getByRole('heading', { name, exact: true }).waitFor();
    assert.equal(await field('Slug').getAttribute('readonly'), '');
    assert.equal(await field('Slug').inputValue(), slug);

    const others = await Promise.all([newBarber(), newBarber()]);
    localSql(
      `
      insert into public.barber_profiles (id) values (:'barber'), (:'other_a'), (:'other_b');
      insert into public.barber_services (barber_id, service_category_id, price_cents, archived_at)
      values (:'barber', :'id', 4500, null), (:'other_a', :'id', 6000, null), (:'other_b', :'id', 7000, now());
    `,
      [
        '-v',
        'barber=' + barber.id,
        '-v',
        'other_a=' + others[0].id,
        '-v',
        'other_b=' + others[1].id,
        '-v',
        'id=' + categoryId,
      ],
    );
    assertRawBody(
      await impact(categoryId),
      { affectedCount: 2 },
      'Archive counts current offering barbers',
    );
    assertRawBody(
      await impact(categoryId, { p_min_cents: 4500, p_max_cents: 6000 }),
      { affectedCount: 0 },
      'Both bounds inclusive; archived service excluded',
    );
    assertRawBody(
      await impact(categoryId, { p_min_cents: 5000, p_max_cents: 5500 }),
      { affectedCount: 2 },
      'Both out-of-range active services counted',
    );
    assert.equal(
      (
        await rpc('admin_service_category_impact', token, {
          p_id: categoryId,
          p_min_cents: 6000,
          p_max_cents: 4500,
        })
      ).status,
      422,
    );

    const edit = {
      id: categoryId,
      displayName: name,
      displayOrder: 1,
      minPriceCents: 4500,
      maxPriceCents: 6000,
    };
    const slugAttempt = await edge(
      'update',
      token,
      JSON.stringify({ ...edit, slug: 'replacement' }),
    );
    assert.equal(slugAttempt.status, 409);
    assertRawBody(
      slugAttempt.body,
      { error: 'slug_immutable' },
      'Direct immutable slug enforcement',
    );
    const conflict = await edge(
      'update',
      token,
      JSON.stringify({ ...edit, minPriceCents: 5000, maxPriceCents: 5500 }),
    );
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error, 'category_price_conflict');

    await field('Minimum price (AUD cents)').fill('5000');
    await field('Maximum price (AUD cents)').fill('5500');
    await page
      .getByRole('button', { name: 'Save changes', exact: true })
      .click();
    await page
      .getByText('2 active barber prices fall outside this range.', {
        exact: false,
      })
      .waitFor();
    assert.equal((await detail(categoryId)).category.maxPriceCents, 15000);
    await screenshot('price-impact');
    await field('Display order').fill('1');
    await field('Minimum price (AUD cents)').fill('4500');
    await field('Maximum price (AUD cents)').fill('6000');
    await page
      .getByRole('button', { name: 'Save changes', exact: true })
      .click();
    await page
      .getByText('0 active barber prices fall outside the proposed range.')
      .waitFor();
    await page
      .getByRole('button', { name: 'Save price bounds', exact: true })
      .click();
    await page.getByText('Changes saved.', { exact: true }).waitFor();
    const saved = await detail(categoryId);
    assert.equal(saved.category.displayOrder, 1);
    assert.equal(saved.category.maxPriceCents, 6000);
    console.log(
      'PASS Browser creates, validates price bounds, edits and reorders; raw APIs block a crafted slug change and conflicting bounds',
    );

    await page
      .getByRole('button', { name: 'Review archive', exact: true })
      .click();
    await page
      .getByText('2 barbers currently offer this category.', { exact: true })
      .waitFor();
    await screenshot('archive-preview');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.equal((await detail(categoryId)).category.archivedAt, null);
    await page
      .getByRole('button', { name: 'Review archive', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Archive category', exact: true })
      .click();
    await page
      .getByText('Archived service category', { exact: true })
      .waitFor();
    await screenshot('audit-history');
    const archived = await detail(categoryId);
    assert.ok(archived.category.archivedAt);
    assertRawBody(
      archived.events.map((r) => r.action),
      [
        'service_category.archived',
        'service_category.updated',
        'service_category.created',
      ],
      'Category changes newest first',
    );
    assert.ok(archived.events.every((r) => r.actorId === admin.id));
    assert.equal(archived.events[1].before.displayOrder, 3);
    assert.equal(archived.events[1].after.displayOrder, 1);
    let after = null;
    for (;;) {
      const archivedPage = await list({ p_archived: true, p_after: after });
      if (archivedPage.rows.some((r) => r.id === categoryId)) break;
      assert.ok(
        archivedPage.nextCursor && archivedPage.nextCursor !== after,
        'Archived category is listed',
      );
      after = archivedPage.nextCursor;
    }
    assert.equal(
      (
        await rpc('admin_list_service_categories', token, {
          p_after: categoryId,
        })
      ).status,
      422,
    );
    await page.goto(
      route + '?status=archived' + (after ? '&after=' + after : ''),
    );
    await page.getByRole('link', { name, exact: true }).waitFor();
    console.log(
      'PASS Archive preview matches seeded active barbers, cancel preserves the category, confirm archives and retains the audited before/after values',
    );
    return categoryId;
  } finally {
    for (const id of [...seed, ...(categoryId ? [categoryId] : [])])
      await edge('archive', token, JSON.stringify({ id }));
  }
}
