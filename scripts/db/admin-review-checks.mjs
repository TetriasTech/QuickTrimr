import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';

import {
  adminReviewDirectorySchema,
  adminReviewPreviewSchema,
} from '../../packages/validation/src/contracts/admin-reviews.ts';

import { assertRawBody } from './api-test-helpers.mjs';

export async function assertReviewModerationDenied(rpc, token, id) {
  for (const [name, input] of [
    ['admin_list_reviews', {}],
    ['admin_preview_review_visibility', { p_review_id: id }],
    [
      'admin_confirm_review_visibility',
      { p_review_id: id, p_visible: false, p_reason: 'QA', p_expected: {} },
    ],
  ]) {
    const result = await rpc(name, token, input);
    assert.ok([401, 403].includes(result.status), name);
    assertRawBody(
      Object.keys(result.body).sort(),
      ['code', 'details', 'hint', 'message'],
      name,
    );
    assert.equal(result.body.details ?? null, null);
  }
}

export async function verifyReviewModeration({
  page,
  rpc,
  token,
  serviceToken,
  localSql,
  client,
  barber,
  admin,
  newProfile,
}) {
  const [otherClient, secondBarber] = await Promise.all([
    newProfile('client'),
    newProfile('barber'),
  ]);
  const script = await readFile(
    new URL('./fixtures/admin-reviews.sql', import.meta.url),
    'utf8',
  );
  const {
    Low: low,
    High: high,
    Returned: returned,
    Legacy: legacy,
  } = JSON.parse(
    localSql(script, [
      '-v',
      'client=' + client.id,
      '-v',
      'barber=' + barber.id,
      '-v',
      'other_client=' + otherClient.id,
      '-v',
      'second_barber=' + secondBarber.id,
    ]),
  );
  const origin = 'http://127.0.0.1:3102';
  const path = origin + '/reviews';
  const url = path + '?barberId=' + barber.id;
  const evidence = resolve('docs/qa/evidence/P5-T12');
  await mkdir(evidence, { recursive: true });
  const screenshot = (name) =>
    page.locator('main').screenshot({ path: resolve(evidence, name + '.png') });
  const list = async (filter = {}) => {
    const response = await rpc('admin_list_reviews', token, filter);
    assert.equal(response.status, 200, response.body.message);
    return adminReviewDirectorySchema.parse(response.body);
  };
  const preview = async (id) => {
    const response = await rpc('admin_preview_review_visibility', token, {
      p_review_id: id,
    });
    assert.equal(response.status, 200, response.body.message);
    const { review, ...impact } = adminReviewPreviewSchema.parse(response.body);
    assert.equal(review.id, impact.reviewId);
    return impact;
  };
  const confirm = (impact, reason = 'QA moderation') =>
    rpc('admin_confirm_review_visibility', token, {
      p_review_id: impact.reviewId,
      p_visible: !impact.visible,
      p_reason: reason,
      p_expected: impact,
    });
  const moderationAudits = (id) =>
    JSON.parse(
      localSql(
        `
    select coalesce(jsonb_agg(jsonb_build_object('actor',actor_id,'reason',reason,
      'before',previous_value,'after',new_value) order by created_at,id),'[]')
    from public.audit_logs where entity_type='reviews' and entity_id=:'review_id'
      and action='review.visibility_updated';
  `,
        ['-v', 'review_id=' + id],
      ),
    );
  const publicRating = async (expected, count) => {
    const result = await rpc('get_public_barber_profile', serviceToken, {
      p_client_id: client.id,
      p_barber_id: barber.id,
      p_after: null,
      p_service_category_id: null,
    });
    assert.equal(result.status, 200, result.body.message);
    assert.ok(result.body.profile, 'Fixture eligible for public profile read');
    assert.equal(result.body.profile.rating, expected);
    assert.equal(result.body.profile.ratingCount, count);
  };
  const media = async (visible) => {
    const result = await rpc('review_public_media', serviceToken, {
      p_barber_id: barber.id,
      p_review_ids: [low.id],
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.length, visible ? 1 : 0);
    if (visible) assert.equal(result.body[0].photoIds.length, 1);
  };
  const target = { p_barber_id: barber.id };
  const second = { p_barber_id: secondBarber.id };

  try {
    const first = await list(second);
    assert.equal(first.rows.length, 20);
    assert.ok(first.nextCursor);
    const next = await list({
      ...second,
      p_before: first.nextCursor.createdAt,
      p_before_id: first.nextCursor.id,
    });
    assert.equal(next.rows.length, 2);
    const ids = [...first.rows, ...next.rows].map((row) => row.id);
    assert.equal(new Set(ids).size, 22);
    assert.deepEqual(
      ids,
      [...ids].sort().reverse(),
      'Stable tie-break for identical timestamps',
    );
    const primary = await list(target);
    assert.deepEqual(
      primary.rows.map((r) => r.id).sort(),
      [low.id, high.id, returned.id].sort(),
    );
    assert.deepEqual(
      (
        await list({
          ...target,
          p_rating: 3.5,
          p_visible: false,
          p_client_id: otherClient.id,
        })
      ).rows.map((r) => r.id),
      [returned.id],
    );
    assert.deepEqual(
      (await list({ ...target, p_client_id: client.id })).rows.map((r) => r.id),
      [low.id],
    );
    assert.equal(
      (await rpc('admin_list_reviews', token, { p_rating: 4.25 })).status,
      422,
    );
    assert.equal(
      (await rpc('admin_list_reviews', token, { p_before_id: low.id })).status,
      422,
    );
    assert.equal(
      (
        await rpc('admin_preview_review_visibility', token, {
          p_review_id: legacy.id,
        })
      ).status,
      404,
    );
    const original = await preview(low.id);
    assertRawBody(
      original.before,
      { rating: 3, count: 2 },
      'Initial visible set',
    );
    assertRawBody(original.after, { rating: 5, count: 1 }, 'Projected hide');
    assert.equal((await confirm(original, ' \t ')).status, 422);
    assert.deepEqual(moderationAudits(low.id), []);
    console.log(
      'PASS Exact barber, customer, half-star and visibility filters, stable 20/2 results, strict response fields and blank-reason rejection',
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
    const ready = createInterface({ input: block.stdout });
    let opening;
    try {
      block.stdin.write(
        'begin; lock table public.reviews in access exclusive mode; select 1;\n',
      );
      assert.equal((await ready[Symbol.asyncIterator]().next()).value, '1');
      opening = page.goto(url, { waitUntil: 'commit' });
      const loading = page.getByText('Loading reviews…', { exact: true });
      await loading.waitFor({ timeout: 6000 });
      await loading.screenshot({ path: resolve(evidence, 'loading.png') });
    } finally {
      block.stdin.end('rollback;\n');
      await released;
      ready.close();
      await opening;
    }
    await page
      .getByRole('table', { name: 'Submitted reviews', exact: true })
      .waitFor();
    await screenshot('directory');
    await page.getByLabel('Visibility', { exact: true }).selectOption('hidden');
    await page.getByLabel('Rating', { exact: true }).selectOption('3.5');
    await page
      .getByLabel('Customer reference', { exact: true })
      .fill(otherClient.id);
    await page
      .getByRole('button', { name: 'Apply filters', exact: true })
      .click();
    await page
      .getByRole('link', {
        name: 'Synthetic moderation example Returned',
        exact: true,
      })
      .waitFor();
    assert.equal(
      await page
        .getByRole('table', { name: 'Submitted reviews' })
        .getByRole('row')
        .count(),
      2,
    );
    await page.goto(url + '&clientId=' + randomUUID());
    await page.getByText('No reviews match these filters').waitFor();
    await screenshot('empty');
    await page.goto(path + '?barberId=invalid');
    await page.getByText('Could not load reviews').waitFor();
    await screenshot('error');
    await page.goto(url);
    await page
      .getByRole('link', {
        name: 'Synthetic moderation example Low',
        exact: true,
      })
      .click();
    await page.getByRole('link', { name: low.bookingId, exact: true }).click();
    await page.waitForURL('**/bookings/' + low.bookingId);
    await page
      .getByRole('heading', { name: 'Booking record', exact: true })
      .waitFor();
    await page.goBack();
    await publicRating(3, 2);
    await media(true);
    const open = async (title) => {
      await page.getByRole('button', { name: title, exact: true }).click();
      const dialog = page.getByRole('dialog', {
        name: title + '?',
        exact: true,
      });
      await dialog.waitFor();
      return dialog;
    };
    let dialog = await open('Hide review');
    await dialog.getByText('3.00 stars · 2 visible reviews').waitFor();
    await dialog.getByText('5.00 stars · 1 visible review').waitFor();
    assert.equal(
      await dialog
        .getByRole('button', { name: 'Hide review', exact: true })
        .isDisabled(),
      true,
    );
    await screenshot('preview');

    assert.equal(
      (await confirm(await preview(returned.id), 'QA intervening restore'))
        .status,
      200,
    );
    await dialog.getByLabel('Reason (required)').fill('Synthetic hide reason');
    await dialog
      .getByRole('button', { name: 'Hide review', exact: true })
      .click();
    await page
      .getByText(
        'The rating or visibility changed. Review the updated preview before confirming again.',
      )
      .waitFor();
    await screenshot('stale-preview');
    assert.deepEqual(
      moderationAudits(low.id),
      [],
      'Stale preview made no mutation audit',
    );
    await publicRating(3.17, 3);

    dialog = await open('Hide review');
    await dialog.getByText('3.17 stars · 3 visible reviews').waitFor();
    await dialog.getByText('4.25 stars · 2 visible reviews').waitFor();
    await dialog
      .getByLabel('Reason (required)')
      .fill('  Synthetic hide reason  ');
    await dialog
      .getByRole('button', { name: 'Hide review', exact: true })
      .click();
    await page.getByText('Review hidden.', { exact: true }).waitFor();
    await publicRating(4.25, 2);
    await media(false);
    assertRawBody(
      moderationAudits(low.id),
      [
        {
          actor: admin.id,
          reason: 'Synthetic hide reason',
          before: { visible: true },
          after: { visible: false },
        },
      ],
      'Visibility and reason audited',
    );

    dialog = await open('Restore review');
    await dialog.getByText('4.25 stars · 2 visible reviews').waitFor();
    await dialog.getByText('3.17 stars · 3 visible reviews').waitFor();
    await dialog
      .getByLabel('Reason (required)')
      .fill('Synthetic restore reason');
    await dialog
      .getByRole('button', { name: 'Restore review', exact: true })
      .click();
    await page.getByText('Review restored.', { exact: true }).waitFor();
    await publicRating(3.17, 3);
    await media(true);
    await screenshot('restored');
    assert.equal(moderationAudits(low.id).length, 2);
    console.log(
      'PASS Browser filters, booking link, reasoned hide and restore, stale re-confirmation, public rating and media eligibility',
    );

    for (const expectedVisibility of [true, false, true]) {
      const impact = await preview(low.id);
      assert.equal(impact.visible, expectedVisibility);
      const attempts = await Promise.all(
        Array.from({ length: 3 }, () =>
          confirm(impact, 'QA concurrent moderator'),
        ),
      );
      assert.deepEqual(
        attempts.map((attempt) => attempt.status).sort(),
        [200, 409, 409],
      );
      await publicRating(impact.after.rating, impact.after.count);
    }
    assert.equal(moderationAudits(low.id).length, 5);
    await confirm(await preview(returned.id));
    const last = await preview(high.id);
    assertRawBody(last.after, { rating: null, count: 0 }, 'Unrated fallback');
    assert.equal((await confirm(last)).status, 200);
    await publicRating(null, 0);
    console.log(
      'PASS Three real overlapping confirmations produce exactly one mutation and audit per round; last hide results in an unrated barber',
    );
    return low.id;
  } finally {
    // Retain review and audit records while keeping the synthetic profile off public feeds.
    localSql(
      `update public.profiles set onboarding_completed_at=null where id=:'barber';
      update public.barber_profiles set public_area_id=null where id=:'barber';
      delete from public.public_areas where id='review:' || :'barber';`,
      ['-v', 'barber=' + barber.id],
    );
  }
}
