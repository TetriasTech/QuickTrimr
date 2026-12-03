import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { CONTRACTS } from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody } from './api-test-helpers.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const { project, stack, sql, users, fixture, post, tokens, rpc } =
  await completionFixtures(process.argv[2]);
assert.equal(project, 'quicktrimr_review_test');
const invoke = (name, body, token = tokens.clientA) =>
  post('/functions/v1/' + name, body, token);
const submit = (bookingId, rating, text) =>
  invoke('create-review', {
    bookingId,
    rating,
    ...(text === undefined ? {} : { text }),
  });
const reviewResponse = CONTRACTS['create-review'].responseSchema;
const moderationResponse =
  CONTRACTS['update-review-admin-visibility'].responseSchema;
const projections = CONTRACTS['read-client-bookings'].responseSchema;
const completionAt = new Date(Date.now() - 60_000).toISOString();
const resolutionAt = new Date(Date.now() - 30_000).toISOString();
const lateAt = new Date(
  Date.now() - (14 * 24 * 60 * 60 + 60) * 1000,
).toISOString();
const expectedDeadline = (value) =>
  Date.parse(value) + 14 * 24 * 60 * 60 * 1000;

for (const [name, body] of [
  ['create-review', { bookingId: randomUUID(), rating: 4.5 }],
  ['read-client-bookings', { segment: 'past' }],
  [
    'update-review-admin-visibility',
    { reviewId: randomUUID(), visible: false, reason: 'QA' },
  ],
]) {
  for (const token of [null, 'invalid-token']) {
    assert.equal(
      (await invoke(name, body, token)).status,
      401,
      name + ' rejects missing or invalid authentication',
    );
  }
}

function completion({
  reason = 'RULE-COMPLETE-06',
  at = completionAt,
  barberUser,
} = {}) {
  const booking = fixture({ status: 'completed', barberUser });
  sql(`insert into public.booking_status_history(booking_id,to_status,reason,created_at)
    values(${q(booking.id)},'completed',${q(reason)},${q(at)});`);
  return booking;
}

function dispute(
  status,
  { at = resolutionAt, bookingStatus = 'admin_resolved' } = {},
) {
  const booking = fixture({ status: bookingStatus });
  sql(`insert into public.disputes(booking_id,status,resolved_at)
    values(${q(booking.id)},${q(status)},${at ? q(at) : 'null'});`);
  // A completed history record predating the review deadline must not control
  // either eligible admin outcome.
  sql(`insert into public.booking_status_history(booking_id,to_status,reason,created_at)
    values(${q(booking.id)},'completed','RULE-COMPLETE-06',${q(lateAt)});`);
  return booking;
}

async function detail(bookingId) {
  const response = await invoke('read-client-bookings', { bookingId });
  assert.equal(response.status, 200, 'Owned detail');
  return projections.parse(response.body).booking;
}

const previous = await rpc(
  'list_client_bookings',
  { p_segment: 'past', p_cursor: null },
  tokens.clientA,
);
assertRawBody(
  previous,
  { status: 200, body: { items: [], nextCursor: null } },
  'Legacy page',
);

const visibleReviews = [];
const allow = [
  ...['06', '03', '02', '04'].map((rule) => ({
    booking: completion({ reason: 'RULE-COMPLETE-' + rule }),
    at: completionAt,
  })),
  ...['resolved_barber_paid', 'resolved_partial_refund'].map((status) => ({
    booking: dispute(status),
    at: resolutionAt,
  })),
];
const secondary = await invoke('read-client-bookings', { segment: 'past' });
assert.equal(secondary.status, 200);
const { page } = projections.parse(secondary.body);
const currentLegacyDetail = await rpc(
  'get_client_booking',
  {
    p_booking_id: allow[0].booking.id,
    p_include_completion: true,
  },
  tokens.clientA,
);
assert.equal(currentLegacyDetail.status, 200);
assert.ok(
  !('review' in currentLegacyDetail.body),
  'Existing mobile RPC shape is preserved',
);
for (const [index, { booking, at }] of allow.entries()) {
  const { review } = await detail(booking.id);
  assert.equal(review.eligible, true);
  assert.equal(Date.parse(review.deadline), expectedDeadline(at));
  assert.equal(review.reviewId, null);
  assert.deepEqual(
    page.items.find((item) => item.id === booking.id).review,
    review,
  );
  const rating = index < 4 ? 4.5 : 4;
  const text = index === 0 ? '  ' + '💈'.repeat(500) + '  ' : undefined;
  const made = await submit(booking.id, rating, text);
  assert.equal(made.status, 200, 'Allowed review outcome');
  const receipt = reviewResponse.parse(made.body);
  assert.equal(receipt.rating, rating);
  visibleReviews.push(receipt.reviewId);
  assert.deepEqual((await detail(booking.id)).review, {
    ...review,
    eligible: false,
    reviewId: receipt.reviewId,
  });
}
assert.equal(
  sql(
    `select char_length(text) from public.reviews where id=${q(visibleReviews[0])}`,
  ),
  '500',
  'Text persisted after trim without splitting surrogate pairs',
);
assert.equal(
  sql(
    `select text is null from public.reviews where id=${q(visibleReviews[1])}`,
  ),
  't',
  'Rating-only review',
);
console.log(
  'PASS all four completion and both eligible resolution outcomes; owned list/detail and matching deadlines; 500 trimmed Unicode characters and rating-only storage',
);

const fullyRefunded = completion();
sql(
  `update public.payments set status='refunded',refunded_cents=gross_cents where id=${q(fullyRefunded.payment)};`,
);
const denied = [
  ['open', dispute('open', { at: null, bookingStatus: 'disputed' })],
  [
    'under review',
    dispute('under_review', { at: null, bookingStatus: 'disputed' }),
  ],
  ['cancelled', fixture({ status: 'cancelled' })],
  [
    'unsettled',
    fixture({ status: 'completed_by_barber', deadlineSeconds: 120 }),
  ],
  [
    'final prompt',
    fixture({ status: 'completion_prompt_sent', deadlineSeconds: 120 }),
  ],
  ['client refunded', dispute('resolved_client_refund')],
  ['operational', dispute('resolved_operational')],
  ['cancelled dispute', dispute('cancelled')],
  ['full refund on a completed booking', fullyRefunded],
  ['missing resolution stamp', dispute('resolved_barber_paid', { at: null })],
];
for (const [label, booking] of denied) {
  assertRawBody(
    await submit(booking.id, 4.5),
    { status: 409, body: { error: 'booking_not_reviewable' } },
    label,
  );
  assert.deepEqual((await detail(booking.id)).review, {
    deadline: null,
    eligible: false,
    reviewId: null,
  });
}
for (const booking of [
  ...['06', '03', '02', '04'].map((rule) =>
    completion({ reason: 'RULE-COMPLETE-' + rule, at: lateAt }),
  ),
  ...['resolved_barber_paid', 'resolved_partial_refund'].map((status) =>
    dispute(status, { at: lateAt }),
  ),
]) {
  const { review } = await detail(booking.id);
  assert.equal(review.eligible, false);
  assert.equal(Date.parse(review.deadline), expectedDeadline(lateAt));
  assertRawBody(
    await submit(booking.id, 4.5),
    { status: 409, body: { error: 'review_window_closed' } },
    'Closed deadline',
  );
}
sql(
  "update private.platform_config set value='1' where key='review_deadline_days'",
);
try {
  const at = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  assertRawBody(
    await submit(completion({ at }).id, 4.5),
    { status: 409, body: { error: 'review_window_closed' } },
    'Live deadline reads configuration',
  );
} finally {
  sql(
    "update private.platform_config set value='14' where key='review_deadline_days'",
  );
}
console.log(
  'PASS denied outcomes; expired submissions on all six eligible paths; server configuration changes the cutoff',
);

const booking = completion();
for (const token of [tokens.clientB, tokens.barberA, tokens.admin]) {
  assertRawBody(
    await invoke(
      'create-review',
      { bookingId: booking.id, rating: 4.5 },
      token,
    ),
    { status: 403, body: { error: 'forbidden' } },
    'Ineligible caller',
  );
}
assertRawBody(
  await invoke(
    'read-client-bookings',
    { bookingId: booking.id },
    tokens.clientB,
  ),
  { status: 404, body: { error: 'not_found' } },
  'Foreign detail',
);
assertRawBody(
  await invoke('read-client-bookings', { segment: 'past' }, tokens.clientB),
  { status: 200, body: { page: { items: [], nextCursor: null } } },
  'Foreign list',
);
assertRawBody(
  await invoke('read-client-bookings', { segment: 'past' }, tokens.barberA),
  { status: 403, body: { error: 'forbidden' } },
  'Barber cannot read client booking views',
);
const invalidRead = await invoke('read-client-bookings', {
  segment: 'invalid',
});
assert.equal(invalidRead.status, 422);
assert.ok(invalidRead.body.fields._request);
for (const invalid of [
  { rating: 4.25 },
  { rating: 5.5 },
  { rating: 0 },
  { rating: 4.5, text: '💈'.repeat(501) },
  { rating: 4.5, text: ' ' },
  { rating: 4.5, barberRating: 5, barberRatingCount: 999 },
]) {
  const result = await invoke('create-review', {
    bookingId: booking.id,
    ...invalid,
  });
  assert.equal(
    result.status,
    422,
    'Invalid rating, text or attempted aggregate override',
  );
  assert.equal(result.body.error, 'validation_failed');
}

const state = await rpc(
  'read_booking_review_state',
  { p_booking_id: booking.id },
  tokens.clientA,
);
assert.equal(state.status, 200);
const commit = {
  p_client_id: users.clientA,
  p_booking_id: booking.id,
  p_rating: 3.5,
  p_text: null,
  p_facts: state.body.facts,
  p_window_days: state.body.windowDays,
  p_deadline: state.body.facts.completedAt + 14 * 24 * 60 * 60 * 1e6,
};
assert.equal(
  (await rpc('commit_booking_review', commit, tokens.clientA)).status,
  403,
  'Application role cannot call the write worker directly',
);
assert.equal(
  (
    await rpc(
      'commit_booking_review',
      { ...commit, p_deadline: state.body.serverNow },
      stack.SERVICE_ROLE_KEY,
    )
  ).status,
  409,
  'Locked write rechecks cutoff independently of the earlier decision',
);
const changed = completion();
const beforeChange = await rpc(
  'read_booking_review_state',
  { p_booking_id: changed.id },
  tokens.clientA,
);
assert.equal(beforeChange.status, 200);
sql(
  `update public.payments set status='refunded',refunded_cents=gross_cents where id=${q(changed.payment)};`,
);
assertRawBody(
  await rpc(
    'commit_booking_review',
    {
      ...commit,
      p_booking_id: changed.id,
      p_facts: beforeChange.body.facts,
    },
    stack.SERVICE_ROLE_KEY,
  ),
  { status: 200, body: { stale: true } },
  'A refund between eligibility evaluation and commit invalidates the snapshot',
);
const racing = await Promise.all([
  submit(booking.id, 3.5),
  submit(booking.id, 3.5),
  submit(completion().id, 3.5),
]);
assert.deepEqual(racing.map((value) => value.status).sort(), [200, 200, 409]);
assertRawBody(
  racing.find((value) => value.status === 409),
  { status: 409, body: { error: 'review_already_exists' } },
  'Parallel submission conflict',
);
const receipts = racing
  .filter((value) => value.status === 200)
  .map((value) => reviewResponse.parse(value.body))
  .sort((a, b) => a.barberRatingCount - b.barberRatingCount);
visibleReviews.push(...receipts.map((receipt) => receipt.reviewId));
assert.deepEqual(
  receipts.map((receipt) => receipt.barberRatingCount),
  [7, 8],
);
assert.equal(receipts[1].barberRating, 4.13);
assert.equal(
  sql(`select count(*) from public.reviews where booking_id=${q(booking.id)}`),
  '1',
);
const duplicateCommit = await rpc(
  'commit_booking_review',
  commit,
  stack.SERVICE_ROLE_KEY,
);
assert.equal(duplicateCommit.status, 409);
assert.equal(duplicateCommit.body.message, 'review_already_exists');

console.log(
  'PASS 403 cross-client and role denial; 422 quarter-stars, invalid text and aggregate override; duplicate and independent parallel submissions; 4.125 rounds to 4.13',
);

const area = 'review:' + randomUUID();
const category = randomUUID();
const barbers = [users.barberA, users.barberB].map(q).join(',');
sql(`begin;
  insert into public.service_categories(id,slug,display_name,description,display_order,min_price_cents,max_price_cents)
  values(${q(category)},${q('review_' + category.replaceAll('-', ''))},'Synthetic Review Service','',1,2000,15000);
  insert into public.public_areas(id,code,label,vintage,source_url,attribution,archive_sha256,boundary)
  values(${q(area)},${q(area)},'Synthetic Review Area',2021,'https://example.invalid/synthetic',
    'Synthetic',repeat('a',64),'SRID=4326;MULTIPOLYGON(((150 -34,152 -34,152 -33,150 -33,150 -34)))');
  update public.barber_profiles set bio='Synthetic review profile',years_experience=4,public_area_id=${q(area)},
    service_radius_km=10,service_area='SRID=4326;POINT(151.2 -33.8)'::extensions.geography
    where id in (${barbers});
  insert into private.stripe_connect_accounts
    (barber_id,platform_account_id,stripe_account_id,account_status,charges_enabled,payouts_enabled)
    select id,'acct_ReviewFixturePlatform','acct_ReviewFixture'||replace(id::text,'-',''),'verified',true,true
    from public.barber_profiles where id in (${barbers});
  insert into public.barber_services(barber_id,service_category_id,price_cents)
    select id,${q(category)},4503 from public.barber_profiles where id in (${barbers});
  commit;`);

const readProfile = (barberId) =>
  invoke('get-public-barber-profile', { barberId });
async function profileRating(barberId, expected, count) {
  const result = await readProfile(barberId);
  assert.equal(result.status, 200);
  const { profile } = result.body;
  assert.ok(profile, 'Public profile exists');
  assert.equal(profile.rating, expected);
  assert.equal(profile.ratingCount, count);
  const keys = Object.keys(profile);
  for (const privateKey of [
    'clientId',
    'reviews',
    'reviewId',
    'text',
    'bookingId',
  ])
    assert.ok(
      !keys.includes(privateKey),
      'Public response has no review details',
    );
}
await profileRating(users.barberA, 4.13, 8);
await profileRating(users.barberB, null, 0);

const secondBarber = await submit(completion({ barberUser: 'barberB' }).id, 4);
assert.equal(secondBarber.status, 200);
const search = (after) =>
  rpc(
    'search_nearby_barbers',
    {
      p_client_id: users.clientA,
      p_request: {
        serviceCategoryId: category,
        bookingType: 'scheduled',
        lat: -33.8,
        lng: 151.2,
        radiusKm: 10,
        limit: 1,
      },
      p_after: after,
    },
    stack.SERVICE_ROLE_KEY,
  );
async function searchRating(barberId, rating, after = null) {
  const result = await search(after);
  assert.equal(result.status, 200);
  assert.equal(result.body.rows.length, 1);
  assert.equal(result.body.rows[0].result.barberId, barberId);
  assert.equal(result.body.rows[0].result.rating, rating);
  return result.body.nextKey;
}
const next = await searchRating(users.barberA, 4.13);
assert.equal(next.rating, 4.13);
assert.equal(await searchRating(users.barberB, 4, next), null);

const existingReview = visibleReviews[0];
const moderation = (visible, token = tokens.admin, reviewId = existingReview) =>
  invoke(
    'update-review-admin-visibility',
    { reviewId, visible, reason: 'Synthetic moderation reason' },
    token,
  );
for (const token of [
  tokens.clientA,
  tokens.clientB,
  tokens.barberA,
  tokens.admin,
]) {
  assertRawBody(
    await moderation(false, token),
    { status: 403, body: { error: 'forbidden' } },
    'Admin role and active session required',
  );
}
assert.equal(
  (await rpc('admin_dashboard_session', { p_operation: 'open' }, tokens.admin))
    .status,
  200,
);
const badModeration = await invoke(
  'update-review-admin-visibility',
  {
    reviewId: existingReview,
    visible: false,
    reason: ' ',
  },
  tokens.admin,
);
assert.equal(badModeration.status, 422);
assert.ok(badModeration.body.fields.reason);
assertRawBody(
  await moderation(false, tokens.admin, randomUUID()),
  { status: 404, body: { error: 'not_found' } },
  'Missing review is reported only after the admin guard',
);
const hide = await moderation(false);
assert.equal(hide.status, 200);
const hideAudit = moderationResponse.parse(hide.body);
assert.equal(hideAudit.visible, false);
await profileRating(users.barberA, 4.07, 7);
await searchRating(users.barberA, 4.07);
const reveal = await moderation(true);
assert.equal(reveal.status, 200);
assert.equal(moderationResponse.parse(reveal.body).visible, true);
await profileRating(users.barberA, 4.13, 8);
const allHidden = await Promise.all(
  visibleReviews.map((id) => moderation(false, tokens.admin, id)),
);
assert.ok(
  allHidden.every((value) => value.status === 200),
  'All parallel hides succeeded',
);
await profileRating(users.barberA, null, 0);
const unratedNext = await searchRating(users.barberB, 4);
assert.equal(await searchRating(users.barberA, null, unratedNext), null);
console.log(
  'PASS public profiles and keyset discovery use the same rounded average; active-admin-only audited hide and unhide; concurrent moderation and unrated fallback',
);

const reviewsPath = '/rest/v1/reviews?select=id&booking_id=eq.' + booking.id;
assertRawBody(
  await apiJson(stack, reviewsPath, tokens.clientB),
  { status: 200, body: [] },
  'Foreign review read',
);
assert.equal(
  (
    await apiJson(
      stack,
      '/rest/v1/reviews?id=eq.' + existingReview,
      tokens.clientA,
      {
        method: 'PATCH',
        body: JSON.stringify({ rating: 5, visible: true }),
      },
    )
  ).status,
  403,
);
assert.equal(
  (
    await apiJson(
      stack,
      '/rest/v1/barber_profiles?id=eq.' + users.barberA,
      tokens.barberA,
      {
        method: 'PATCH',
        body: JSON.stringify({ rating: 5, rating_count: 999 }),
      },
    )
  ).status >= 400,
  true,
);
assert.equal(
  sql(
    `select relrowsecurity from pg_class where oid='private.barber_review_ratings'::regclass`,
  ),
  't',
);
for (const token of [tokens.clientA, tokens.barberA, tokens.admin]) {
  for (const [method, headers, body] of [
    ['GET', { 'accept-profile': 'private' }],
    [
      'POST',
      { 'content-profile': 'private' },
      { barber_id: users.barberA, rating: 5, rating_count: 999 },
    ],
    ['PATCH', { 'content-profile': 'private' }, { rating: 5 }],
    ['DELETE', { 'content-profile': 'private' }],
  ]) {
    const result = await apiJson(
      stack,
      '/rest/v1/barber_review_ratings?barber_id=eq.' + users.barberA,
      token,
      { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) },
    );
    assert.equal(
      result.status,
      406,
      'The role cannot access the private aggregate via ' + method,
    );
  }
}
assert.equal(
  sql(
    `select count(*) from public.audit_logs where entity_type='reviews' and entity_id in (${visibleReviews.map(q)}) and action='review.created' and actor_id=${q(users.clientA)} and not (new_value ? 'text')`,
  ),
  '8',
);
assert.equal(
  sql(`select (previous_value->>'visible')||(new_value->>'visible') from public.audit_logs
    where id=${q(hideAudit.auditLogId)} and actor_id=${q(users.admin)} and action='review.visibility_updated'
      and reason='Synthetic moderation reason'`),
  'truefalse',
);
assertRawBody(
  await apiJson(
    stack,
    '/rest/v1/audit_logs?id=eq.' + hideAudit.auditLogId,
    tokens.admin,
    {
      method: 'PATCH',
      body: JSON.stringify({ reason: 'Changed' }),
    },
  ),
  { status: 200, body: [] },
  'RLS exposes no rows to an audit mutation',
);
assert.equal(
  sql(
    `select reason from public.audit_logs where id=${q(hideAudit.auditLogId)}`,
  ),
  'Synthetic moderation reason',
);
const legacy = completion();
const legacyId = randomUUID();
sql(
  `insert into public.reviews(id,booking_id) values(${q(legacyId)},${q(legacy.id)});`,
);
assert.deepEqual((await detail(legacy.id)).review, {
  eligible: false,
  deadline: new Date(expectedDeadline(completionAt))
    .toISOString()
    .replace('Z', '000Z'),
  reviewId: legacyId,
});
assertRawBody(
  await submit(legacy.id, 4.5),
  { status: 409, body: { error: 'review_already_exists' } },
  'Retained foundation row still enforces one review per booking',
);
console.log(
  'PASS RLS and foreign read denial; direct writes denied; append-only audits without review text; legacy ID-only reviews preserved',
);
