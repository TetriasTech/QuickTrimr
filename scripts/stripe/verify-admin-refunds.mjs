import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { createAdminFinancialWorkflow } from '../../supabase/functions/_shared/stripe/admin-financial-handler.ts';
import { createAdminRefundProvider } from '../../supabase/functions/_shared/stripe/admin-refund.ts';
import { createSandboxStripe } from '../../supabase/functions/_shared/stripe/sandbox.ts';
import { apiJson, assertRawBody, makeUsers } from '../db/api-test-helpers.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';
import { localStatus } from '../db/local-api.mjs';
import { queryLocal as sql } from '../db/verify.mjs';

const key = process.env.STRIPE_SECRET_KEY;
const account = process.env.STRIPE_CONNECT_SANDBOX_ACCOUNT_ID;
const secret = process.env.STRIPE_WEBHOOK_SECRET;
const { stripe, verifyPlatform } = createSandboxStripe(key, account);
assert.ok(secret?.startsWith('whsec_'), 'Local signed webhook configuration.');
async function provider(call) {
  try {
    return await call();
  } catch (error) {
    const status = Number.isInteger(error?.statusCode) ? error.statusCode : 0;
    const transient =
      error?.type === 'StripeConnectionError' ||
      status === 429 ||
      status >= 500;
    throw new Error(
      `Synthetic Stripe call failed (HTTP ${status || 'unavailable'}). Provider details suppressed.`,
      { cause: transient ? 'transient' : 'provider' },
    );
  }
}
await provider(verifyPlatform);

const stack = localStatus();
const { users, tokens } = await makeUsers(stack, {
  additional: ['admin'],
  adversarialMetadata: true,
});
const serviceToken = stack.SERVICE_ROLE_KEY;
const post = (path, token, body) =>
  apiJson(stack, path, token, {
    method: 'POST',
    body: JSON.stringify(body),
  });
const rpc = (name, token, body) => post('/rest/v1/rpc/' + name, token, body);
const edge = (name, token, body) => post('/functions/v1/' + name, token, body);
const client = q(users.clientA);
const barber = q(users.barberA);
const admin = q(users.admin);
sql(`
  insert into public.profiles (id, role, verification_status)
  values (${client},'client','not_started'),(${barber},'barber','not_started'),(${admin},'admin','not_started');
  insert into public.client_profiles (id) values (${client});
  insert into public.barber_profiles (id) values (${barber});
`);
const captured = 4503;
const commission = 900;
const cancellationRefund = 3378;
const reason = 'Synthetic operator approval for the refund evidence.';
const authorize = (intent, token = tokens.admin) =>
  rpc('authorize_admin_financial_operation', token, { p_intent: intent });
const resolveDispute = (input, token = tokens.admin) =>
  edge('admin-resolve-dispute', token, input);
const refundBooking = (input, token = tokens.admin) =>
  edge('admin-issue-refund', token, input);

async function chargeFixture(
  status = 'disputed',
  method = 'pm_card_visa',
  originalCancelled = false,
) {
  const requestId = randomUUID();
  const bookingId = randomUUID();
  const paymentId = randomUUID();
  const disputeId = status === 'disputed' ? randomUUID() : null;
  const stripeIntent = await provider(() =>
    stripe.paymentIntents.create({
      amount: captured,
      currency: 'aud',
      payment_method: method,
      automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
      confirm: true,
      metadata: {
        quicktrimr_request_id: requestId,
        quicktrimr_test: 'TRIMR-95',
      },
      expand: ['latest_charge.balance_transaction'],
    }),
  );
  assert.equal(stripeIntent.status, 'succeeded');
  const charge = stripeIntent.latest_charge;
  assert.ok(charge && typeof charge === 'object' && !charge.livemode);
  let balance = charge.balance_transaction;
  for (
    let attempt = 0;
    (!balance || typeof balance === 'string') && attempt < 40;
    attempt++
  ) {
    await delay(250);
    balance = (
      await provider(() =>
        stripe.charges.retrieve(charge.id, {
          expand: ['balance_transaction'],
        }),
      )
    ).balance_transaction;
  }
  assert.ok(balance && typeof balance === 'object');
  const original = originalCancelled
    ? await provider(() =>
        stripe.refunds.create(
          {
            charge: charge.id,
            amount: cancellationRefund,
            metadata: { quicktrimr_cancellation_id: bookingId },
          },
          { idempotencyKey: 'quicktrimr:cancellation-refund:' + bookingId },
        ),
      )
    : null;
  if (original) assert.equal(original.status, 'succeeded');
  const net = captured - commission;
  const priorRefund = original ? cancellationRefund : 0;
  sql(`begin;
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for)
      values(${q(requestId)},${client},${barber},'scheduled','accepted',now()-interval '1 day');
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,
        service_price_cents,commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(bookingId)},${q(requestId)},${client},${barber},'scheduled',${q(status)},
        ${captured},20,${captured},${commission},${net});
    insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,
        barber_net_cents,refunded_cents,stripe_payment_intent_id,stripe_charge_id,stripe_balance_transaction_id,
        processing_fee_cents)
      values(${q(paymentId)},${q(requestId)},${q(bookingId)},${q(priorRefund ? 'partially_refunded' : 'captured')},
        ${captured},${commission},${net},${priorRefund},${q(stripeIntent.id)},${q(charge.id)},${q(balance.id)},${balance.fee});
    insert into private.payment_capture_events(payment_id,booking_id,outcome)
      values(${q(paymentId)},${q(bookingId)},'captured');
    ${
      disputeId
        ? `insert into public.disputes(id,booking_id,status,reason_category,description)
      values(${q(disputeId)},${q(bookingId)},'open','service_issue','Synthetic support case');`
        : ''
    }
    ${
      status === 'completed'
        ? `update public.barber_earnings set status='available', available_at=now()
      where booking_id=${q(bookingId)};`
        : ''
    }
    ${
      original
        ? `
      insert into private.booking_cancellations(booking_id,payment_id,actor_id,confirmed_at,rule_applied,
        refund_cents,inconvenience_cents,status,due_at)
      values (${q(bookingId)},${q(paymentId)},${client},now(),'RULE-CANCEL-03',${cancellationRefund},
        ${captured - cancellationRefund},'succeeded',null);
      insert into private.stripe_refund_mappings(operation_id,payment_id,stripe_refund_id,amount_cents,
        provider_status,is_cancellation)
      values (${q(bookingId)},${q(paymentId)},${q(original.id)},${cancellationRefund},'succeeded',true);
      update public.barber_earnings set status='available',available_at=now(),commission_cents=0,
        barber_net_cents=${captured - cancellationRefund} where booking_id=${q(bookingId)};
    `
        : ''
    }
  commit;`);
  return {
    bookingId,
    paymentId,
    disputeId,
    intent: stripeIntent.id,
    charge: charge.id,
    fee: balance.fee,
    original,
  };
}
const state = (bookingId) =>
  JSON.parse(
    sql(`
  select jsonb_build_object(
    'booking', b.status, 'dispute', d.status, 'resolvedAt', d.resolved_at, 'earning', e.status,
    'net', e.barber_net_cents, 'refunded', p.refunded_cents, 'payment', p.status,
    'hold', private.has_stripe_payment_review_hold(b.id),
    'history', (select count(*) from public.booking_status_history where booking_id=b.id),
    'cancellation', (select status from private.booking_cancellations where booking_id=b.id)
  )
  from public.bookings b join public.payments p on p.booking_id=b.id
    join public.barber_earnings e on e.booking_id=b.id left join public.disputes d on d.booking_id=b.id
  where b.id=${q(bookingId)};
`),
  );
const resolution = (book, outcome = 'resolved_partial_refund', extra = {}) => ({
  disputeId: book.disputeId,
  reviewedRefundedCents: 0,
  outcome,
  reason,
  ...(outcome === 'resolved_partial_refund' ? { refundCents: 2001 } : {}),
  ...extra,
});
const refund = (book, refundCents, expected = 0, extra = {}) => ({
  bookingId: book.bookingId,
  reviewedRefundedCents: expected,
  reason,
  refundCents,
  ...extra,
});
const verifyReceipt = (body) => {
  assert.equal(
    body.refundedCents +
      body.barberNetCents +
      body.platformAfterProcessingCents +
      body.retainedProcessingFeeCents,
    body.capturedCents,
    'The Stripe-confirmed integer-cent allocation reconciles.',
  );
  assert.equal(body.capturedCents, captured);
};
const observation = (book) =>
  provider(() => stripe.refunds.list({ charge: book.charge, limit: 100 }));
async function settled(call, label) {
  let response = await call();
  for (let attempt = 0; response.status === 202 && attempt < 6; attempt++) {
    await delay(500);
    // Advance the retry clock only on this synthetic completed-provider case.
    const operationId = response.body.operationId;
    sql(`update private.admin_financial_operations set due_at=now()
      where id=${q(operationId)} and state='pending' and claim_id is null;`);
    response = await call();
  }
  assert.equal(
    response.status,
    200,
    label + ': ' + JSON.stringify(response.body?.error ?? ''),
  );
  verifyReceipt(response.body);
  return response.body;
}
async function signedRefundEvent(refundObject) {
  const payload = JSON.stringify({
    id: 'evt_QA' + randomUUID().replaceAll('-', ''),
    object: 'event',
    type: refundObject.status === 'failed' ? 'refund.failed' : 'refund.updated',
    livemode: false,
    data: { object: refundObject },
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload,
    secret,
  });
  for (let replay = 0; replay < 2; replay++) {
    const response = await apiJson(
      stack,
      '/functions/v1/stripe-webhook',
      undefined,
      {
        method: 'POST',
        headers: { 'stripe-signature': signature },
        body: payload,
      },
    );
    assert.equal(response.status, 200);
    assert.equal(Boolean(response.body.duplicate), replay === 1);
  }
  assert.equal(
    (await edge('stripe-webhook/sweep', serviceToken, {})).status,
    200,
  );
}

async function waitProvider(id, target) {
  const deadline = Date.now() + 6 * 60_000;
  while (Date.now() < deadline) {
    try {
      const item = await provider(() => stripe.refunds.retrieve(id));
      if (item.status === target) return item;
    } catch (error) {
      if (error.cause !== 'transient') throw error;
    }
    await delay(5000);
  }
  throw new Error(
    'Synthetic Stripe refund did not reach ' + target + ' before timeout.',
  );
}
async function verifyResolutions() {
  const late = await chargeFixture('disputed', 'pm_card_refundFail');
  const lateIntent = resolution(late);
  assert.equal(
    (await resolveDispute(lateIntent)).status,
    403,
    'Dashboard session is required even for an admin.',
  );
  assert.equal(
    (
      await rpc('admin_dashboard_session', tokens.admin, {
        p_operation: 'open',
      })
    ).body.status,
    'active',
  );
  const lateReceipt = await settled(
    () => resolveDispute(lateIntent),
    'Verified asynchronous refund initially settles',
  );
  console.log('PASS Stripe asynchronous failure fixture initially settled');

  const [
    partial,
    full,
    paid,
    operational,
    standalone,
    cancellation,
    queuedCase,
    pending,
  ] = await Promise.all([
    chargeFixture(),
    chargeFixture(),
    chargeFixture(),
    chargeFixture(),
    chargeFixture('completed'),
    chargeFixture('cancelled', 'pm_card_visa', true),
    chargeFixture('disputed', 'pm_card_refundFail'),
    chargeFixture('disputed', 'pm_card_pendingRefund'),
  ]);
  const [queuedReceipt, pendingResponse] = await Promise.all([
    settled(
      () => resolveDispute(resolution(queuedCase)),
      'Queued correction fixture initially settles',
    ),
    resolveDispute(resolution(pending)),
  ]);
  assert.equal(pendingResponse.status, 202);
  assert.equal(state(pending.bookingId).dispute, 'open');
  assert.equal(state(pending.bookingId).earning, 'pending');
  assert.equal(state(pending.bookingId).refunded, 0);
  assert.equal(state(pending.bookingId).hold, true);
  sql(
    `update public.barber_earnings set status='queued_for_payout' where booking_id=${q(queuedCase.bookingId)};`,
  );

  for (const token of [tokens.clientA, tokens.barberA]) {
    const rejected = await resolveDispute(resolution(partial), token);
    assert.equal(rejected.status, 403);
    assertRawBody(
      rejected.body,
      { error: 'forbidden' },
      'Only verified admin can resolve',
    );
    assert.equal(
      (await refundBooking(refund(standalone, 10), token)).status,
      403,
    );
    assert.equal((await authorize(resolution(partial), token)).status, 403);
  }
  assert.ok(
    [401, 403].includes(
      (await resolveDispute(resolution(partial), serviceToken)).status,
    ),
  );
  assert.ok(
    [401, 403].includes(
      (await edge('admin-resolve-dispute', undefined, resolution(partial)))
        .status,
    ),
  );
  assert.equal(
    (
      await apiJson(
        stack,
        '/rest/v1/admin_financial_operations?select=id',
        tokens.clientA,
      )
    ).status,
    404,
  );
  assert.equal(
    sql(
      `select relrowsecurity from pg_class where oid='private.admin_financial_operations'::regclass`,
    ),
    't',
  );
  for (const role of ['anon', 'authenticated', 'service_role'])
    assert.equal(
      sql(
        `select has_table_privilege(${q(role)}, 'private.admin_financial_operations', 'SELECT,INSERT,UPDATE,DELETE')`,
      ),
      'f',
    );

  const partialIntent = resolution(partial);
  assert.equal(
    (await resolveDispute({ ...partialIntent, reason: '  ' })).status,
    422,
  );
  assert.equal(
    (await resolveDispute({ ...partialIntent, refundCents: captured + 1 }))
      .status,
    422,
  );
  assert.equal(
    (await resolveDispute({ ...partialIntent, refundCents: captured })).status,
    422,
  );
  assert.equal(
    (
      await resolveDispute({
        ...partialIntent,
        resolvedAt: new Date().toISOString(),
      })
    ).status,
    422,
  );
  assert.equal(
    (await resolveDispute({ ...partialIntent, reviewedRefundedCents: 1 }))
      .status,
    409,
  );
  assert.equal(state(partial.bookingId).refunded, 0);
  assert.equal((await observation(partial)).data.length, 0);
  console.log(
    'PASS Direct API denies unpermitted roles, malformed reasons, forged fields and stale or excessive amounts',
  );

  const race = await Promise.all(
    Array.from({ length: 6 }, () => resolveDispute(partialIntent)),
  );
  assert.ok(
    race.every((item) => [200, 202].includes(item.status)),
    'Competing retries share one durable operation.',
  );
  const partialReceipt = await settled(
    () => resolveDispute(partialIntent),
    'Partial dispute refund',
  );
  assert.equal(partialReceipt.platformRetainedCents, 500);
  assert.equal(partialReceipt.barberNetCents, 2002);
  assert.equal((await observation(partial)).data.length, 1);
  assertRawBody(
    (await resolveDispute(partialIntent)).body,
    partialReceipt,
    'Exact replay returns saved receipt',
  );
  assert.equal(
    (
      await resolveDispute({
        ...partialIntent,
        reason: 'Different operation after closure.',
      })
    ).status,
    409,
  );
  assert.equal(state(partial.bookingId).resolvedAt, partialReceipt.resolvedAt);
  assert.equal(state(partial.bookingId).history, 1);
  assert.equal(
    sql(`select count(*) from public.audit_logs where id=${q(partialReceipt.auditLogId)}
  and actor_id=${admin} and actor_role='admin' and reason=${q(reason)}
  and new_value->>'refundCents'='2001' and new_value->>'platformRetainedCents'='500'`),
    '1',
  );
  console.log(
    'PASS Six concurrent requests and later replay created exactly one Stripe refund and one resolution',
  );
  console.log(
    'Synthetic dashboard payment: https://dashboard.stripe.com/test/payments/' +
      partial.intent,
  );

  const fullReceipt = await settled(
    () => resolveDispute(resolution(full, 'resolved_client_refund')),
    'Full refund',
  );
  assert.equal(fullReceipt.bookingStatus, 'refunded');
  assert.equal(fullReceipt.earningStatus, 'reversed');
  assert.equal(fullReceipt.refundCents, captured);
  assert.equal(state(full.bookingId).net, 0);
  const paidReceipt = await settled(
    () => resolveDispute(resolution(paid, 'resolved_barber_paid')),
    'Barber paid',
  );
  assert.equal(paidReceipt.barberNetCents, captured - commission);
  assert.equal(paidReceipt.earningStatus, 'available');
  assert.equal((await observation(paid)).data.length, 0);
  assert.equal(
    (await resolveDispute(resolution(operational, 'resolved_operational')))
      .status,
    422,
  );
  await settled(
    () =>
      resolveDispute(
        resolution(operational, 'resolved_operational', {
          financialOutcome: 'resolved_partial_refund',
          refundCents: 501,
        }),
      ),
    'Operational outcome with explicit financial disposition',
  );
  assert.equal(state(operational.bookingId).dispute, 'resolved_operational');
  assert.equal(state(operational.bookingId).earning, 'available');
  console.log(
    'PASS All approved dispute outcomes apply the exact authorised disposition',
  );

  const first = refund(standalone, 2001);
  const simultaneous = await Promise.all([
    refundBooking(first),
    refundBooking(refund(standalone, 1000)),
  ]);
  const winner = simultaneous.findIndex(({ status }) =>
    [200, 202].includes(status),
  );
  assert.notEqual(winner, -1);
  assert.equal(simultaneous[1 - winner].status, 409);
  const a = winner === 0 ? 2001 : 1000;
  const firstReceipt = await settled(
    () => refundBooking(refund(standalone, a)),
    'First standalone refund',
  );
  const secondReceipt = await settled(
    () => refundBooking(refund(standalone, 501, a)),
    'Cumulative standalone refund',
  );
  assert.equal(secondReceipt.refundedCents, firstReceipt.refundedCents + 501);
  assert.equal(
    secondReceipt.platformRetainedCents,
    Math.floor((commission * (captured - a - 501)) / captured),
  );
  assert.equal(
    (await refundBooking(refund(standalone, captured, a + 501))).status,
    422,
  );
  const cancellationReceipt = await settled(
    () => refundBooking(refund(cancellation, 500, cancellationRefund)),
    'Extra cancellation refund',
  );
  assert.equal(
    cancellationReceipt.barberNetCents,
    captured - cancellationRefund - 500,
  );
  assert.equal(cancellationReceipt.platformRetainedCents, 0);
  assert.equal(cancellationReceipt.bookingStatus, 'cancelled');
  assert.equal(
    (await refundBooking(refund(queuedCase, 1, queuedReceipt.refundedCents)))
      .status,
    409,
  );
  console.log(
    'PASS Standalone and cumulative cancellation refunds preserve the approved allocation and payment bounds',
  );

  const realProvider = createAdminRefundProvider(key, account);
  const failure = await chargeFixture('disputed', 'pm_card_refundFail');
  const failureIntent = resolution(failure);
  const testWorkflow = createAdminFinancialWorkflow({
    supabaseUrl: stack.API_URL,
    anonKey: stack.ANON_KEY,
    serviceRoleKey: serviceToken,
    provider: async (job) => {
      await realProvider(job);
      throw new Error(
        'Synthetic disconnect after Stripe accepted the operation.',
      );
    },
    log: { error() {} },
  });
  const failureReply = await testWorkflow.handler('resolution')(
    new Request(stack.API_URL + '/functions/v1/admin-resolve-dispute', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + tokens.admin,
        'content-type': 'application/json',
      },
      body: JSON.stringify(failureIntent),
    }),
  );
  assert.equal(failureReply.status, 202);
  assert.equal(state(failure.bookingId).dispute, 'open');
  assert.equal(state(failure.bookingId).refunded, 0);
  const { operationId: interruptedId } = await failureReply.json();
  // Keep the test case waiting for a signed terminal event while other
  // synthetic cases sweep their own work in the shared runtime.
  sql(`update private.admin_financial_operations set due_at='infinity'
    where id=${q(interruptedId)} and state='pending' and claim_id is null;`);
  const failureId = (await observation(failure)).data[0].id;
  console.log(
    'PASS Simulated disconnect leaves the dispute, booking, payment and earning unresolved',
  );

  const pendingProvider = (await observation(pending)).data[0];
  const lateId = (await observation(late)).data[0].id;
  const queuedId = (await observation(queuedCase)).data[0].id;
  const [ready, lateFailure, queuedFailure, initialFailure] = await Promise.all(
    [
      waitProvider(pendingProvider.id, 'succeeded'),
      waitProvider(lateId, 'failed'),
      waitProvider(queuedId, 'failed'),
      waitProvider(failureId, 'failed'),
    ],
  );
  for (const fact of [ready, lateFailure, queuedFailure, initialFailure])
    await signedRefundEvent(fact);
  assert.equal(state(late.bookingId).booking, 'disputed');
  assert.equal(state(late.bookingId).dispute, 'under_review');
  assert.equal(state(late.bookingId).earning, 'pending');
  assert.equal(state(late.bookingId).refunded, 0);
  assert.equal(state(late.bookingId).resolvedAt, null);
  assert.equal(state(late.bookingId).hold, true);
  assert.equal(state(queuedCase.bookingId).earning, 'queued_for_payout');
  assert.equal(state(queuedCase.bookingId).refunded, 0);
  assert.equal(state(queuedCase.bookingId).hold, true);
  assert.equal(
    sql(
      `select state from private.admin_financial_operations where id=${q(queuedReceipt.operationId)}`,
    ),
    'review',
  );
  assert.equal(state(pending.bookingId).dispute, 'resolved_partial_refund');
  const failed = await resolveDispute(failureIntent);
  assert.equal(failed.status, 502);
  assert.equal(state(failure.bookingId).dispute, 'open');
  assert.equal(state(failure.bookingId).history, 0);
  assert.equal(state(failure.bookingId).refunded, 0);
  assert.equal((await observation(failure)).data.length, 1);
  assert.equal(
    (await resolveDispute({ ...failureIntent, reason: 'Fresh reason only.' }))
      .status,
    409,
  );
  const replacement = await resolveDispute({
    ...failureIntent,
    reason: 'Synthetic explicit replacement approval.',
    replacesOperationId: failed.body.fields.operationId,
  });
  assert.equal(replacement.status, 409);
  assert.equal(replacement.body.error, 'refund_requires_review');
  assert.notEqual(
    replacement.body.fields.operationId,
    failed.body.fields.operationId,
  );
  assert.equal((await observation(failure)).data.length, 1);
  assert.equal(state(failure.bookingId).hold, true);
  assert.equal(state(failure.bookingId).dispute, 'open');
  assert.equal((await observation(late)).data.length, 1);
  assert.ok(
    lateReceipt.resolvedAt,
    'Original settlement receipt remains recorded.',
  );
  console.log(
    'PASS Signed replay settled pending work, restored unpaid holds after late failure, preserved a queued earning, and held a Stripe-rejected replacement for review',
  );
}

async function verifyCancellationReplacement() {
  assert.equal(
    (
      await rpc('admin_dashboard_session', tokens.admin, {
        p_operation: 'open',
      })
    ).body.status,
    'active',
  );
  const book = await chargeFixture('cancelled', 'pm_card_refundFail', true);
  const originalFailure = await waitProvider(book.original.id, 'failed');
  await signedRefundEvent(originalFailure);
  assert.equal(state(book.bookingId).cancellation, 'failed');
  assert.equal(state(book.bookingId).earning, 'pending');
  assert.equal(state(book.bookingId).refunded, 0);
  assert.equal(
    (await refundBooking(refund(book, cancellationRefund))).status,
    409,
  );
  assert.equal(
    (
      await refundBooking(
        refund(book, cancellationRefund - 1, 0, {
          replacesOperationId: book.bookingId,
        }),
      )
    ).status,
    422,
  );
  const approved = refund(book, cancellationRefund, 0, {
    replacesOperationId: book.bookingId,
  });
  const authorization = await authorize(approved);
  assert.equal(authorization.status, 200);
  const { operationId } = authorization.body;
  assert.notEqual(operationId, book.bookingId);

  // A controlled provider-success fact tests the exact settlement and the
  // stale cancellation worker in a transaction that cannot escape into Stripe.
  sql(`begin;
    set local request.jwt.claim.role = 'service_role';
    do $qa$
    declare
      batch jsonb := public.claim_admin_financial_operations(${q(operationId)});
      settlement jsonb;
    begin
      settlement := public.finish_admin_financial_operation(${q(operationId)},
        (batch->'jobs'->0->>'claimId')::uuid,
        jsonb_build_object('status','succeeded','chargeDisputed',false,
          'refundId',${q('re_QA' + randomUUID().replaceAll('-', ''))},'refundedCents',${cancellationRefund},
          'barberNetCents',${captured - cancellationRefund},'platformRetainedCents',0,
          'retainedProcessingFeeCents',${book.fee},'platformAfterProcessingCents',${-book.fee}));
      assert settlement->>'state' = 'succeeded';
      assert settlement->'receipt'->>'bookingStatus' = 'cancelled';
      assert settlement->'receipt'->>'earningStatus' = 'available';
      assert settlement->'receipt'->>'platformRetainedCents' = '0';
      assert not private.has_stripe_payment_review_hold(${q(book.bookingId)});
      assert public.record_booking_cancellation_refund(${q(book.bookingId)},${q(book.intent)},
        ${q(book.charge)},${q(book.original.id)},'failed',${cancellationRefund}) = 'succeeded';
      assert (select refunded_cents from public.payments where id=${q(book.paymentId)}) = ${cancellationRefund};
      assert (select provider_status from private.stripe_refund_mappings where operation_id=${q(book.bookingId)}) = 'failed';
    end $qa$;
    rollback;`);
  console.log(
    'PASS Rollback-only success fact released the original cancellation allocation at zero commission and blocked a stale worker replay',
  );

  const result = await refundBooking(approved);
  assert.equal(result.status, 409);
  assertRawBody(
    result.body,
    {
      error: 'refund_requires_review',
      fields: { operationId },
    },
    'Stripe rejected a second refund to the same synthetic card.',
  );
  assert.equal(state(book.bookingId).cancellation, 'failed');
  assert.equal(state(book.bookingId).refunded, 0);
  assert.equal(state(book.bookingId).hold, true);
  assert.equal(state(book.bookingId).earning, 'pending');
  await signedRefundEvent(originalFailure);
  assert.equal((await observation(book)).data.length, 1);
  assertRawBody(
    (await refundBooking(approved)).body,
    result.body,
    'Cancellation replacement review receipt is stable.',
  );
  assert.equal(
    (await refundBooking({ ...approved, reason: 'Different reason.' })).status,
    409,
  );
  console.log(
    'PASS Failed cancellation refund required explicit approval for the original amount and remained held when Stripe rejected the replacement',
  );
}

async function verifyPayoutHold() {
  assert.equal(
    (
      await rpc('admin_dashboard_session', tokens.admin, {
        p_operation: 'open',
      })
    ).body.status,
    'active',
  );
  const book = await chargeFixture('completed');
  for (const token of [
    tokens.clientA,
    tokens.clientB,
    tokens.barberA,
    tokens.admin,
  ]) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const result = await apiJson(
        stack,
        '/rest/v1/admin_financial_operations?id=eq.' + book.bookingId,
        token,
        {
          method,
          ...(['POST', 'PATCH'].includes(method) ? { body: '{}' } : {}),
        },
      );
      assert.equal(
        result.status,
        404,
        'Private operation storage denies ' + method,
      );
    }
    const denied = await rpc('claim_admin_financial_operations', token, {});
    assert.ok([401, 403].includes(denied.status));
    const finish = await rpc('finish_admin_financial_operation', token, {
      p_operation_id: book.bookingId,
      p_claim_id: book.bookingId,
      p_fact: null,
    });
    assert.ok([401, 403].includes(finish.status));
  }
  console.log(
    'PASS Private refund storage rejects API reads and writes, and only the service worker can claim or finish work',
  );
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const realProvider = createAdminRefundProvider(key, account);
  const workflow = createAdminFinancialWorkflow({
    supabaseUrl: stack.API_URL,
    anonKey: stack.ANON_KEY,
    serviceRoleKey: serviceToken,
    provider: async (job) => {
      entered.resolve();
      await resume.promise;
      return realProvider(job);
    },
  });
  const approval = refund(book, 750);
  const request = workflow.handler('refund')(
    new Request(stack.API_URL + '/functions/v1/admin-issue-refund', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + tokens.admin,
        'content-type': 'application/json',
      },
      body: JSON.stringify(approval),
    }),
  );
  try {
    await Promise.race([
      entered.promise,
      request.then(() => {
        throw new Error(
          'Approved synthetic operation did not enter the provider.',
        );
      }),
    ]);
    assert.equal(state(book.bookingId).earning, 'available');
    assert.equal(state(book.bookingId).hold, true);
    sql(`begin;
      set local lock_timeout='500ms';
      select id from public.bookings where id=${q(book.bookingId)} for update nowait;
      select id from public.payments where id=${q(book.paymentId)} for update nowait;
      do $test$
      begin
        update public.barber_earnings set status='queued_for_payout' where booking_id=${q(book.bookingId)};
        raise exception 'Expected the durable refund hold to block payout';
      exception when check_violation then
        if sqlerrm <> 'stripe_payment_review_hold' then raise; end if;
      end
      $test$;
      rollback;`);
    assert.equal(
      (
        await refundBooking(
          refund(book, 750, 0, { reason: 'Competing approval' }),
        )
      ).status,
      409,
    );
  } finally {
    resume.resolve();
  }
  assert.ok([200, 202].includes((await request).status));
  await settled(
    () => refundBooking(approval),
    'Refund resumes after overlapping payout attempt',
  );
  assert.equal((await observation(book)).data.length, 1);
  assert.equal(state(book.bookingId).hold, false);
  console.log(
    'PASS Parallel payout attempt acquired booking and payment locks while Stripe was blocked, and the durable refund hold rejected the payout',
  );
}

if (process.argv.includes('--cancellation-replacement'))
  await verifyCancellationReplacement();
else if (process.argv.includes('--payout-hold')) await verifyPayoutHold();
else if (process.argv.includes('--dashboard')) {
  const { verifyAdminResolutionDashboard } =
    await import('./admin-resolution-ui-check.mjs');
  await verifyAdminResolutionDashboard({
    stack,
    users,
    tokens,
    chargeFixture,
    observation,
    state,
    sql,
    rpc,
    resolveDispute,
    provider,
    stripe,
    waitProvider,
    artifacts: process.argv[process.argv.indexOf('--dashboard') + 1],
  });
} else await verifyResolutions();
