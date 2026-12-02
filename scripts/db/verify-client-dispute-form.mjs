import assert from 'node:assert/strict';

import {
  clientDisputeFormSchema,
  clientDisputeReceiptSchema,
  openDisputeResponseSchema,
} from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody } from './api-test-helpers.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const { project, stack, sql, fixture, post, tokens } = await completionFixtures(
  process.argv[2],
);
assert.equal(project, 'quicktrimr_dispute_form_test');
const form = clientDisputeFormSchema.parse({
  reasonCategory: 'service_not_provided',
  description: '   Synthetic report for a missed booking.   ',
});
const endpoint = '/functions/v1/open-dispute';
const projection = (bookingId, token) =>
  apiJson(
    stack,
    '/rest/v1/disputes?select=id,status&booking_id=eq.' +
      bookingId +
      '&order=created_at.desc,id.desc&limit=1',
    token,
  );
const dispute = (bookingId, token = tokens.clientA) =>
  post(endpoint, { bookingId, ...form }, token);
const duplicate = { status: 409, body: { error: 'dispute_already_open' } };

for (const status of ['completed_by_barber', 'completion_prompt_sent']) {
  const booking = fixture({ status, deadlineSeconds: 120 });
  assertRawBody(
    await projection(booking.id, tokens.clientA),
    { status: 200, body: [] },
    'Before submission',
  );
  const results = await Promise.all([dispute(booking.id), dispute(booking.id)]);
  assert.equal(results.filter((result) => result.status === 200).length, 1);
  const receipt = openDisputeResponseSchema.parse(
    results.find((result) => result.status === 200).body,
  );
  assertRawBody(
    results.find((result) => result.status !== 200),
    duplicate,
    'Parallel duplicate handling',
  );
  assertRawBody(
    await dispute(booking.id),
    duplicate,
    'An already-open dispute is stable under replay',
  );
  const found = await projection(booking.id, tokens.clientA);
  assertRawBody(
    found,
    { status: 200, body: [{ id: receipt.disputeId, status: 'open' }] },
    'Minimal owned read',
  );
  clientDisputeReceiptSchema.parse(found.body[0]);
  for (const token of [tokens.clientB, tokens.barberA, tokens.barberB]) {
    assertRawBody(
      await projection(booking.id, token),
      { status: 200, body: [] },
      'Foreign read is empty',
    );
  }
  assertRawBody(
    await dispute(booking.id, tokens.clientB),
    { status: 403, body: { error: 'forbidden' } },
    'Foreign mutation denied',
  );
  assert.equal(
    (
      await apiJson(
        stack,
        '/rest/v1/disputes?select=description&booking_id=eq.' + booking.id,
        tokens.clientA,
      )
    ).status,
    403,
  );
  assert.equal(
    sql(`select b.status,e.status,count(d.id)
      from public.bookings b join public.barber_earnings e on e.booking_id=b.id
      join public.disputes d on d.booking_id=b.id where b.id=${q(booking.id)}
      group by b.status,e.status;`),
    'disputed|pending|1',
  );
  assert.equal(
    sql(`select count(*) from public.disputes where id=${q(receipt.disputeId)}
    and reason_category=${q(form.reasonCategory)} and description=${q(form.description)};`),
    '1',
  );
  sql(
    `update public.disputes set status='under_review' where id=${q(receipt.disputeId)};`,
  );
  assertRawBody(
    await projection(booking.id, tokens.clientA),
    { status: 200, body: [{ id: receipt.disputeId, status: 'under_review' }] },
    'Owned projection shows current status',
  );

  const late = fixture({ status, deadlineSeconds: 0 });
  assertRawBody(
    await dispute(late.id),
    { status: 409, body: { error: 'dispute_window_closed' } },
    'Late submission rejected',
  );
  assertRawBody(
    await projection(late.id, tokens.clientA),
    { status: 200, body: [] },
    'No dispute from a late attempt',
  );
}
console.log(
  'PASS both live submission windows, persisted approved reason and trimmed text, parallel duplicate rejection, one pending earning and owned reference recovery',
);
console.log(
  'PASS owner sees the current status, foreign clients and barbers receive no dispute data, and both late submissions leave no dispute',
);
