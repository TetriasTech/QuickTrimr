import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import {
  CONTRACTS,
  publicBarberReviewPageSchema,
} from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody } from './api-test-helpers.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const { project, stack, sql, fixture, users, tokens, post, rpc } =
  await completionFixtures(process.argv[2]);
assert.equal(project, 'quicktrimr_review_ui_test');
const profileArea = 'review-ui:' + randomUUID();
const clientsBarber = users.barberA;
const booking = fixture({ status: 'completed' });
const invoke = (name, body, token = tokens.clientA) =>
  post('/functions/v1/' + name, body, token);
const feed = (after = null, token = tokens.clientA, barberId = clientsBarber) =>
  rpc(
    'list_public_barber_reviews',
    { p_barber_id: barberId, p_after: after },
    token,
  );
const read = (token = tokens.clientA) =>
  invoke(
    'read-client-bookings',
    { bookingId: booking.id, includeReviewDetails: true },
    token,
  );

sql(`begin;
  insert into public.booking_status_history(booking_id,to_status,reason,created_at)
  values(${q(booking.id)},'completed','RULE-COMPLETE-06',now()-interval '1 hour');
  insert into public.public_areas(id,code,label,vintage,source_url,attribution,archive_sha256,boundary)
  values(${q(profileArea)},${q(profileArea)},'Synthetic review suburb',2021,
    'https://example.invalid/synthetic','Synthetic',repeat('a',64),
    'SRID=4326;MULTIPOLYGON(((150 -34,152 -34,152 -33,150 -33,150 -34)))');
  update public.barber_profiles set bio='Synthetic review profile',years_experience=4,public_area_id=${q(profileArea)},
    service_radius_km=10,service_area='SRID=4326;POINT(151.2 -33.8)'::extensions.geography
    where id in (${q(users.barberA)},${q(users.barberB)});
  insert into private.stripe_connect_accounts
    (barber_id,platform_account_id,stripe_account_id,account_status,charges_enabled,payouts_enabled)
    select id,'acct_ReviewUIFixturePlatform','acct_ReviewUIFixture'||replace(id::text,'-',''),'verified',true,true
    from public.barber_profiles where id in (${q(users.barberA)},${q(users.barberB)});
  commit;`);

const before = await read();
assert.equal(before.status, 200);
const beforeView = CONTRACTS['read-client-bookings'].responseSchema.parse(
  before.body,
);
assert.ok(beforeView.reviewServerNow);
assert.equal(beforeView.booking.review.eligible, true);
assert.equal(beforeView.booking.savedReview, null);
const text =
  'Synthetic private-to-author receipt and anonymous profile comment.';
const created = await invoke('create-review', {
  bookingId: booking.id,
  rating: 0.5,
  text,
});
assert.equal(created.status, 200);
const review = { id: created.body.reviewId, rating: 0.5, text };
assertRawBody(
  (await read()).body.booking.savedReview,
  review,
  'Owner receives only the saved review projection',
);
assert.equal((await read(tokens.clientB)).status, 404);
assert.equal((await read(tokens.barberA)).status, 403);
assertRawBody(
  await invoke('create-review', { bookingId: booking.id, rating: 4.5 }),
  { status: 409, body: { error: 'review_already_exists' } },
  'Duplicate matches the saved review read',
);
const legacy = await invoke('read-client-bookings', { bookingId: booking.id });
assert.equal(legacy.status, 200);
assert.ok(
  !('reviewServerNow' in legacy.body) &&
    !('savedReview' in legacy.body.booking),
);

const profile = await invoke(
  'get-public-barber-profile',
  { barberId: clientsBarber },
  tokens.clientB,
);
assert.equal(profile.status, 200);
assert.equal(profile.body.profile.rating, 0.5);
assertRawBody(
  await feed(null, tokens.clientB),
  { status: 200, body: { items: [review], nextCursor: null } },
  'Anonymous signed-in profile review',
);
for (const token of [tokens.barberA, tokens.admin, null]) {
  assert.ok([401, 403].includes((await feed(null, token)).status));
}
const direct = await apiJson(
  stack,
  '/rest/v1/reviews?select=rating,text',
  tokens.clientB,
);
assert.equal(direct.status, 403);
console.log(
  'PASS half-star public profile, server-clock opt-in, owner recovery, duplicate recovery and exact anonymous feed projection with role denials',
);

const older = Array.from({ length: 22 }, () => ({
  id: randomUUID(),
  bookingId: fixture({ status: 'completed' }).id,
}));
const rows = older.map(
  ({ id, bookingId }) =>
    `(${q(id)},${q(bookingId)},${q(clientsBarber)},4.5,now()-interval '2 hours')`,
);
sql(`insert into public.reviews(id,booking_id,barber_id,rating,created_at)
  values ${rows.join(',')};`);
const first = await feed();
assert.equal(first.status, 200);
const firstPage = publicBarberReviewPageSchema.parse(first.body);
const ordered = [
  review.id,
  ...older
    .map((item) => item.id)
    .sort()
    .reverse(),
];
assert.deepEqual(
  firstPage.items.map((item) => item.id),
  ordered.slice(0, 20),
);
assert.equal(firstPage.nextCursor, ordered[19]);
const second = await feed(firstPage.nextCursor);
assert.equal(second.status, 200);
assert.deepEqual(
  second.body.items.map((item) => item.id),
  ordered.slice(20),
);
assert.equal(second.body.nextCursor, null);
assert.equal(
  (await feed(firstPage.nextCursor, tokens.clientA, users.barberB)).status,
  422,
);
assert.equal((await feed(null, tokens.clientA, randomUUID())).body, null);
assert.equal(
  (await rpc('admin_dashboard_session', { p_operation: 'open' }, tokens.admin))
    .status,
  200,
);
for (const visible of [false, true]) {
  const edit = await invoke(
    'update-review-admin-visibility',
    {
      reviewId: review.id,
      visible,
      reason: 'Synthetic review visibility verification',
    },
    tokens.admin,
  );
  assert.equal(edit.status, 200);
  const page = await feed(null, tokens.clientB);
  assert.equal(page.status, 200);
  assert.equal(
    page.body.items.some((item) => item.id === review.id),
    visible,
  );
  assert.deepEqual((await read()).body.booking.savedReview, review);
}
console.log(
  'PASS newest first, tied time order, 20-item pages, invalid foreign cursor, live hide and restore and retained owner recovery',
);
