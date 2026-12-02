import assert from 'node:assert/strict';

import { BOOKING_STATUS } from '../../packages/shared/src/index.ts';
import { clientBookingDetailSchema } from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody } from './api-test-helpers.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const { stack, fixture, rpc, post, sql, tokens } = await completionFixtures(
  process.argv[2],
);
const earlyStatuses = ['paid_confirmed', 'on_the_way', 'arrived'];
const responseStages = ['completed_by_barber', 'completion_prompt_sent'];
const isCompletionAction = (action) =>
  ['confirm_complete', 'report_issue'].includes(action);
const read = (book, token = tokens.clientA, optIn = true) =>
  rpc(
    'get_client_booking',
    {
      p_booking_id: book.id,
      ...(optIn ? { p_include_completion: true } : {}),
    },
    token,
  );

for (const status of BOOKING_STATUS) {
  const responded = responseStages.includes(status);
  const book = fixture({ status, deadlineSeconds: responded ? 120 : null });
  const detail = await read(book);
  assert.equal(detail.status, 200);
  const parsed = clientBookingDetailSchema.parse(detail.body);
  assert.deepEqual(
    parsed.actions.filter(isCompletionAction).sort(),
    responded
      ? ['confirm_complete', 'report_issue']
      : earlyStatuses.includes(status)
        ? ['confirm_complete']
        : [],
  );
  assert.equal('completion' in detail.body, responded);
  if (responded) {
    assert.ok(
      Date.parse(parsed.completion.clientRespondBy) >
        Date.parse(parsed.completion.serverNow),
    );
    assert.equal(
      Date.parse(parsed.completion.clientRespondBy),
      Date.parse(
        sql(
          `select to_jsonb(client_respond_by) #>> '{}' from public.bookings where id=${q(book.id)};`,
        ),
      ),
    );
  }
  const { completion: _clock, actions, ...legacy } = detail.body;
  const oldDetail = await read(book, tokens.clientA, false);
  assertRawBody(
    oldDetail,
    {
      status: 200,
      body: {
        ...legacy,
        actions: actions.filter((action) => !isCompletionAction(action)),
      },
    },
    'Original client booking contract',
  );

  if (responded) {
    const late = fixture({ status, deadlineSeconds: 0 });
    const closed = await read(late);
    assert.equal(closed.status, 200);
    assert.deepEqual(closed.body.actions.filter(isCompletionAction), []);
    assert.ok(
      Date.parse(closed.body.completion.clientRespondBy) <=
        Date.parse(closed.body.completion.serverNow),
    );
    const direct = await post(
      '/functions/v1/confirm-job-complete-by-client',
      { bookingId: late.id },
      tokens.clientA,
    );
    assertRawBody(
      direct,
      { status: 409, body: { error: 'response_window_closed' } },
      'Late action denied server-side',
    );
  }
}
console.log(
  'PASS completion actions, canonical deadline and original payload across every status',
);

const proofMissing = fixture({ proof: false });
const noEarning = fixture({
  status: 'completed_by_barber',
  deadlineSeconds: 120,
});
sql(`delete from public.barber_earnings where booking_id=${q(noEarning.id)};`);
const disputed = fixture({
  status: 'completed_by_barber',
  deadlineSeconds: 120,
});
sql(
  `insert into public.disputes(booking_id,status) values(${q(disputed.id)},'open');`,
);
const review = fixture({
  status: 'completion_prompt_sent',
  deadlineSeconds: 120,
});
sql(`insert into private.stripe_payment_reviews(payment_id,source,object_id,observed_cents,provider_status)
  values(${q(review.payment)},'unmatched_refund','re_CompletionUiReview',100,'succeeded');`);
for (const book of [proofMissing, noEarning, disputed]) {
  const unavailable = await read(book);
  assert.equal(unavailable.status, 200);
  assert.deepEqual(unavailable.body.actions.filter(isCompletionAction), []);
}
const reviewDetail = await read(review);
assert.equal(reviewDetail.status, 200);
assert.deepEqual(reviewDetail.body.actions.filter(isCompletionAction), [
  'report_issue',
]);
console.log(
  'PASS capture, pending earning and dispute gates preserve the separate right to report',
);

const protectedBook = fixture({
  status: 'completed_by_barber',
  deadlineSeconds: 120,
});
for (const [token, status] of [
  [null, 401],
  [tokens.clientB, 404],
  [tokens.barberA, 403],
  [tokens.admin, 403],
]) {
  const response = await read(protectedBook, token);
  assert.equal(response.status, status);
  assert.ok(!('completion' in response.body) && !('actions' in response.body));
}
const raw = await apiJson(
  stack,
  '/rest/v1/bookings?select=client_respond_by&id=eq.' + protectedBook.id,
  tokens.clientA,
);
assert.equal(raw.status, 403);
console.log(
  'PASS owner-only clock and actions, cross-role denial and unchanged raw column access',
);
