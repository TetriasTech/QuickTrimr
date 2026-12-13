import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { bookingCancellationAllocation } from '../../packages/domain/src/index.ts';
import { createAdminFinancialWorkflow } from '../../supabase/functions/_shared/stripe/admin-financial-handler.ts';
import { createCancellationHandler } from '../../supabase/functions/cancel-booking/handler.ts';

import { assertRawBody } from './api-test-helpers.mjs';
import { invariantTarget } from './backend-invariant-target.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

invariantTarget();
const { stack, sql, tokens, fixture, rpc } = await completionFixtures();
const service = stack.SERVICE_ROLE_KEY;
const config = {
  supabaseUrl: stack.API_URL,
  anonKey: stack.ANON_KEY,
  serviceRoleKey: service,
};
const captured = 4503;
const fee = 100;
const hours = 3600;
const uuid = () => randomUUID().replaceAll('-', '');

async function call(handler, path, token, body) {
  const response = await handler(
    new Request('http://localhost/' + path, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, body: await response.json() };
}

function state(book) {
  return JSON.parse(
    sql(`select jsonb_build_object(
    'booking',b.status,'gross',b.gross_cents,'originalCommission',b.commission_cents,
    'originalNet',b.barber_net_cents,'payment',p.status,'refunded',p.refunded_cents,
    'fee',p.processing_fee_cents,'earning',e.status,'payable',e.barber_net_cents,
    'earningId',e.id,'commission',e.commission_cents,'refund',c.status,
    'completions',(select count(*) from public.booking_status_history where booking_id=b.id and to_status='completed'),
    'earnings',(select count(*) from public.barber_earnings where booking_id=b.id),
    'refunds',(select count(*) from private.stripe_refund_mappings where payment_id=p.id)
  ) from public.bookings b join public.payments p on p.booking_id=b.id
    join public.barber_earnings e on e.booking_id=b.id
    left join private.booking_cancellations c on c.booking_id=b.id
  where b.id=${q(book.id)}`),
  );
}

function reconciles(
  { refunded, payable, commission, fee: processingFee },
  expected,
) {
  for (const n of [refunded, payable, commission, processingFee])
    assert.ok(Number.isSafeInteger(n));
  const platformAfterFee = commission - processingFee;
  assert.deepEqual(
    [refunded, payable, platformAfterFee, processingFee],
    expected,
  );
  assert.equal(refunded + payable + platformAfterFee + processingFee, captured);
}

const sample = Date.UTC(2026, 10, 29);
const durationMs = 12 * hours * 1000;
for (const actor of ['client', 'barber']) {
  for (const delta of [-1, 0, 1]) {
    const expected = delta > 0 || actor === 'barber' ? [4503, 0] : [3378, 1125];
    const allocation = bookingCancellationAllocation({
      actor,
      bookingType: 'scheduled',
      evaluatedAtMs: sample,
      scheduledAtMs: sample + durationMs + delta,
      lateCancellationHours: 12,
      capturedCents: captured,
      originalCommissionCents: 900,
      refundPct: 75,
      retainedProcessingFeeCents: fee,
    });
    assert.deepEqual(
      [allocation.refundCents, allocation.barberInconvenienceCents],
      expected,
    );
    assert.equal(
      allocation.ruleApplied,
      delta > 0
        ? 'RULE-CANCEL-02'
        : actor === 'barber'
          ? 'RULE-CANCEL-04'
          : 'RULE-CANCEL-03',
    );
  }
}

const refundFacts = new Map();
const cancel = createCancellationHandler({
  ...config,
  provider: (job) => {
    const fact = refundFacts.get(job.bookingId);
    assert.ok(fact, 'Unexpected cancellation charge.');
    assert.equal(job.capturedCents, captured);
    assert.equal(job.refundCents, fact.cents);
    if (job.refundId) assert.equal(job.refundId, fact.id);
    fact.calls++;
    return Promise.resolve({ id: fact.id, status: fact.status });
  },
});
async function cancelFixture({
  booked = 'scheduled',
  early = false,
  actor = 'clientA',
  refund,
  initially = 'succeeded',
}) {
  const book = fixture({
    bookingType: booked,
    appointmentSeconds: early ? 24 * hours : hours,
    withContact: true,
  });
  const before = state(book);
  const fact = {
    id: 're_Invariants' + uuid(),
    status: initially,
    cents: refund,
    calls: 0,
  };
  refundFacts.set(book.id, fact);
  const preview = await call(cancel, 'cancel-booking', tokens[actor], {
    bookingId: book.id,
    preview: true,
  });
  assert.equal(preview.status, 200, 'Read booking terms');
  const input = {
    bookingId: book.id,
    reviewToken: preview.body.reviewToken,
  };
  const receipt = await call(cancel, 'cancel-booking', tokens[actor], input);
  assert.equal(receipt.status, 200, 'Commit cancellation');
  assert.equal(receipt.body.refundStatus, initially);
  assert.equal(fact.calls, 1);
  const next = state(book);
  assert.deepEqual(
    [next.booking, next.earningId, next.earnings, next.completions],
    ['cancelled', before.earningId, 1, 0],
  );
  assert.deepEqual(
    [next.gross, next.originalCommission, next.originalNet],
    [4503, 900, 3603],
  );
  return { book, fact, before };
}

for (const example of [
  { early: true, refund: 4503, net: 0 },
  { early: true, actor: 'barberA', refund: 4503, net: 0 },
  { refund: 3378, net: 1125 },
  { booked: 'available_now', refund: 2252, net: 2251 },
  { actor: 'barberA', refund: 4503, net: 0 },
  { booked: 'available_now', actor: 'barberA', refund: 4503, net: 0 },
]) {
  const { book } = await cancelFixture(example);
  const actual = state(book);
  reconciles(actual, [example.refund, example.net, -fee, fee]);
  assert.equal(actual.earning, example.net > 0 ? 'available' : 'reversed');
  assert.equal(actual.refunds, 1);
  assert.equal(
    (
      await call(cancel, 'cancel-booking/sweep', service, {
        bookingId: book.id,
      })
    ).body.processed,
    0,
  );
}
console.log(
  'PASS Exact Scheduled cancellation cut-off and six settled cancellation paths with exact refund-up rounding and retained processing cost.',
);

for (const initially of ['pending', 'failed']) {
  const { book, fact, before } = await cancelFixture({
    refund: 3378,
    initially,
  });
  const pending = state(book);
  assert.deepEqual(
    [pending.refunded, pending.earning, pending.payable],
    [0, 'pending', 1125],
  );
  const release = () =>
    rpc('release_barber_earning', { p_earning_id: before.earningId }, service);
  assert.equal((await release()).status, 409);
  if (initially === 'failed') {
    assert.equal(
      (
        await call(cancel, 'cancel-booking/sweep', service, {
          bookingId: book.id,
        })
      ).body.processed,
      0,
    );
    continue;
  }
  const dispute = randomUUID();
  sql(
    `insert into public.disputes(id,booking_id,status) values(${q(dispute)},${q(book.id)},'open')`,
  );
  fact.status = 'succeeded';
  sql(
    `update private.booking_cancellations set due_at=clock_timestamp() where booking_id=${q(book.id)}`,
  );
  assertRawBody(
    await call(cancel, 'cancel-booking/sweep', service, { bookingId: book.id }),
    {
      status: 200,
      body: { processed: 1 },
    },
    'Due refund reconciled',
  );
  assert.equal(state(book).refunded, 3378);
  assert.equal(state(book).earning, 'pending');
  assert.equal((await release()).status, 409);
  sql(
    `update public.disputes set status='resolved_operational' where id=${q(dispute)}`,
  );
  assert.equal((await release()).status, 200);
  const settled = state(book);
  reconciles(settled, [3378, 1125, -fee, fee]);
  assert.deepEqual(
    [
      settled.earning,
      settled.booking,
      settled.earningId,
      settled.earnings,
      settled.completions,
    ],
    ['available', 'cancelled', before.earningId, 1, 0],
  );
}
console.log(
  'PASS Pending and failed refunds and open disputes block earning release. Refund success releases only the original adjusted earning, without completing the booking.',
);

assert.equal(
  (await rpc('admin_dashboard_session', { p_operation: 'open' }, tokens.admin))
    .body.status,
  'active',
);
const adminFacts = new Map();
const workflow = createAdminFinancialWorkflow({
  ...config,
  provider: (job) => {
    const fact = adminFacts.get(job.chargeId);
    assert.ok(fact, 'Unexpected admin refund obligation.');
    assert.deepEqual(
      [
        job.capturedCents,
        job.originalCommissionCents,
        job.refundedBeforeCents,
        job.refundCents,
      ],
      [captured, 900, 0, fact.refund],
    );
    assert.ok(!fact.operation || fact.operation === job.operationId);
    fact.operation = job.operationId;
    fact.calls++;
    return Promise.resolve({
      status: 'succeeded',
      chargeDisputed: false,
      refundId: fact.refund > 0 ? fact.id : null,
      refundedCents: fact.refund,
      barberNetCents: fact.net,
      platformRetainedCents: fact.commission,
      retainedProcessingFeeCents: fee,
      platformAfterProcessingCents: fact.commission - fee,
    });
  },
});
const resolve = workflow.handler('resolution');
for (const example of [
  {
    outcome: 'resolved_partial_refund',
    refund: 2001,
    net: 2002,
    commission: 500,
  },
  { outcome: 'resolved_client_refund', refund: 4503, net: 0, commission: 0 },
  { outcome: 'resolved_barber_paid', refund: 0, net: 3603, commission: 900 },
  {
    outcome: 'resolved_operational',
    financialOutcome: 'resolved_client_refund',
    refund: 4503,
    net: 0,
    commission: 0,
  },
]) {
  const book = fixture({ status: 'disputed' });
  const disputeId = randomUUID();
  sql(`insert into public.disputes(id,booking_id,status,reason_category,description)
    values(${q(disputeId)},${q(book.id)},'open','service_issue','Synthetic dispute')`);
  const charge = sql(
    `select stripe_charge_id from public.payments where id=${q(book.payment)}`,
  );
  const fact = { ...example, id: 're_Invariants' + uuid(), calls: 0 };
  adminFacts.set(charge, fact);
  const input = {
    disputeId,
    outcome: example.outcome,
    ...(example.financialOutcome
      ? { financialOutcome: example.financialOutcome }
      : {}),
    ...(example.outcome === 'resolved_partial_refund'
      ? { refundCents: example.refund }
      : {}),
    reviewedRefundedCents: 0,
    reason: 'Synthetic dispute resolved',
  };
  const submit = () =>
    call(resolve, 'admin-resolve-dispute', tokens.admin, input);
  const replies = await Promise.all(Array.from({ length: 6 }, submit));
  assert.ok(replies.every(({ status }) => status === 200 || status === 202));
  const final = await submit();
  assert.equal(final.status, 200);
  assert.equal(fact.calls, 1);
  assert.equal(final.body.refundedCents, example.refund);
  assert.equal(final.body.barberNetCents, example.net);
  assert.equal(
    final.body.platformAfterProcessingCents,
    example.commission - fee,
  );
  reconciles(state(book), [
    example.refund,
    example.net,
    example.commission - fee,
    fee,
  ]);
  assert.equal(state(book).refunds, example.refund > 0 ? 1 : 0);
  assert.equal(
    sql(
      `select count(*) from private.admin_financial_operations where booking_id=${q(book.id)}`,
    ),
    '1',
  );
  assert.equal(
    sql(
      `select count(*) from public.booking_status_history where booking_id=${q(book.id)}`,
    ),
    '1',
  );
  // Capturing again after dispute settlement must never reopen the provider path.
  const retry = await rpc(
    'capture_authorised_payment',
    { p_payment_id: book.payment, p_step: 'begin' },
    service,
  );
  if (example.refund === 0) assert.equal(retry.body.status, 'captured');
  else assert.equal(retry.status, 409);
}
console.log(
  'PASS Full, partial, barber-paid and operational dispute outcomes exactly reconciled cents and converged on one refund operation per parallel delivery batch.',
);
