import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import Stripe from 'stripe';

import { createCancellationHandler } from '../../supabase/functions/cancel-booking/handler.ts';
import { createCaptureHandler } from '../../supabase/functions/capture-authorised-payment/handler.ts';
import { createRequestPaymentSweep } from '../../supabase/functions/capture-authorised-payment/lifecycle.ts';
import { createCaptureProvider } from '../../supabase/functions/capture-authorised-payment/stripe.ts';
import { createAuthorisationProvider } from '../../supabase/functions/create-payment-authorisation/stripe.ts';
import { createFinancialProvider } from '../../supabase/functions/stripe-webhook/financial-events.ts';
import { createFinancialWorker } from '../../supabase/functions/stripe-webhook/financial-worker.ts';
import { createStripeWebhookHandler } from '../../supabase/functions/stripe-webhook/handler.ts';

import { assertRawBody } from './api-test-helpers.mjs';
import { invariantTarget } from './backend-invariant-target.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

invariantTarget();
const { stack, sql, users, tokens, fixture, post, rpc } =
  await completionFixtures();
const service = stack.SERVICE_ROLE_KEY;
const platform = 'acct_QuickTrimrFixtureOnly';
const key = 'sk_test_QuickTrimrFixtureOnly';
const secret = 'whsec_QuickTrimrFixtureOnly';
const cents = 4503;
const fee = 100;
const stripe = new Stripe(key);
const intents = new Map();
const localFetch = globalThis.fetch;
const providerExpiry = Math.floor(Date.now() / 1000) + 3600;

function hold(book, { failCapture = false } = {}) {
  const id = sql(
    `select stripe_payment_intent_id from public.payments where id=${q(book.payment)}`,
  );
  assert.match(id, /^pi_[a-zA-Z0-9]+$/);
  const suffix = book.payment.replaceAll('-', '');
  const intent = {
    id,
    amount: cents,
    amount_capturable: cents,
    amount_received: 0,
    capture_method: 'manual',
    currency: 'aud',
    livemode: false,
    metadata: { quicktrimr_request_id: book.request },
    status: 'requires_capture',
    latest_charge: {
      id: 'ch_Invariants' + suffix,
      amount: cents,
      amount_captured: 0,
      captured: false,
      currency: 'aud',
      livemode: false,
      paid: true,
      payment_method_details: { card: { capture_before: providerExpiry } },
      balance_transaction: {
        id: 'txn_Invariants' + suffix,
        currency: 'aud',
        fee,
      },
    },
  };
  const entry = { book, intent, failCapture, charges: 0, releases: 0 };
  intents.set(id, entry);
  return entry;
}

// Keep the real Stripe SDK, idempotency key generation and response projection in
// the test. Only the external HTTP response is simulated. Other hosts fail closed.
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.origin === stack.API_URL) return localFetch(input, init);
  assert.equal(
    url.origin,
    'https://api.stripe.com',
    'Unexpected provider origin.',
  );
  if (url.pathname === '/v1/account' && request.method === 'GET')
    return Response.json({ id: platform });
  const [, id, operation] =
    /^\/v1\/payment_intents\/(pi_[A-Za-z0-9]+)(?:\/(capture|cancel))?$/.exec(
      url.pathname,
    ) ?? [];
  const entry = intents.get(id);
  assert.ok(entry, 'Unknown test provider intent.');
  const { intent, book } = entry;
  if (request.method === 'GET' && !operation) return Response.json(intent);
  assert.equal(request.method, 'POST');
  const idempotencyKey = request.headers.get('idempotency-key');
  if (operation === 'capture') {
    assert.equal(idempotencyKey, 'quicktrimr:capture:' + book.payment);
    assert.equal(
      new URLSearchParams(await request.text()).get('amount_to_capture'),
      String(cents),
    );
    if (entry.failCapture)
      return Response.json(
        { error: { type: 'card_error', code: 'card_declined' } },
        { status: 402 },
      );
    assert.ok(['requires_capture', 'succeeded'].includes(intent.status));
    if (intent.status === 'requires_capture') {
      entry.charges++;
      intent.status = 'succeeded';
      intent.amount_received = cents;
      intent.amount_capturable = 0;
      intent.latest_charge.amount_captured = cents;
      intent.latest_charge.captured = true;
    }
  } else {
    assert.equal(operation, 'cancel');
    assert.equal(
      idempotencyKey,
      'quicktrimr:release-unusable-authorisation:' + id,
    );
    assert.ok(['requires_capture', 'canceled'].includes(intent.status));
    if (intent.status === 'requires_capture') entry.releases++;
    intent.status = 'canceled';
    intent.amount_capturable = 0;
  }
  return Response.json(intent);
};

const config = { supabaseUrl: stack.API_URL, serviceRoleKey: service };
const provider = createCaptureProvider(key, platform);
const handler = createCaptureHandler({ ...config, provider });
const sweep = createRequestPaymentSweep({
  ...config,
  authorisation: createAuthorisationProvider(key, platform),
  capture: handler,
});
const financial = createFinancialWorker({
  ...config,
  provider: createFinancialProvider(key, platform),
});
const webhook = createStripeWebhookHandler({
  secrets: [secret],
  refresh: () => assert.fail('No Connect event in this test.'),
  platformId: platform,
  financial,
});
const call = (action, body, token = service) =>
  action(
    new Request('http://localhost/test', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify(body),
    }),
  );

function stored(book) {
  return JSON.parse(
    sql(`select jsonb_build_object(
    'request', r.status, 'payment', p.status, 'cents', p.gross_cents,
    'booking', b.status, 'charge', p.stripe_charge_id, 'fee', p.processing_fee_cents,
    'history', (select count(*) from public.booking_status_history where booking_id=b.id and to_status='paid_confirmed'),
    'notices', (select count(*) from private.payment_capture_events where payment_id=p.id),
    'audit', (select count(*) from public.audit_logs where entity_id=p.id and action in ('payment.captured','payment.capture_failed','payment.authorisation_cancelled'))
  ) from public.payments p join public.booking_requests r on r.id=p.booking_request_id
    left join public.bookings b on b.id=p.booking_id where p.id=${q(book.payment)}`),
  );
}

try {
  const captures = [];
  for (let round = 0; round < 5; round++) {
    const book = fixture({
      status: 'accepted_pending_payment',
      captured: false,
      withContact: round === 0,
    });
    const account = hold(book);
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () =>
        call(handler, { paymentId: book.payment }),
      ),
    );
    for (const response of outcomes) {
      assert.equal(response.status, 200, 'Concurrent capture succeeded.');
      assert.equal((await response.json()).capturedCents, cents);
    }
    assert.equal(account.charges, 1);
    assertRawBody(
      stored(book),
      {
        request: 'accepted',
        payment: 'captured',
        cents,
        booking: 'paid_confirmed',
        charge: account.intent.latest_charge.id,
        fee,
        history: 1,
        notices: 1,
        audit: 1,
      },
      'One captured effect',
    );
    captures.push(account);
  }
  console.log(
    'PASS Five eight-way capture races produced one exact capture, one notice, one history row and one outcome audit per booking.',
  );

  const book = fixture({ status: 'accepted_pending_payment', captured: false });
  const failure = hold(book, { failCapture: true });
  assert.equal((await call(handler, { paymentId: book.payment })).status, 402);
  assertRawBody(
    stored(book),
    {
      request: 'accepted',
      payment: 'capture_failed',
      cents,
      booking: 'accepted_pending_payment',
      charge: null,
      fee: null,
      history: 0,
      notices: 1,
      audit: 1,
    },
    'Capture failed after authorisation',
  );
  assert.equal(failure.charges, 0);
  const [clientNotice, barberNotice] = await Promise.all([
    rpc(
      'get_client_booking_request',
      { p_request_id: book.request },
      tokens.clientA,
    ),
    rpc('get_barber_booking_status', { p_booking_id: book.id }, tokens.barberA),
  ]);
  for (const reply of [clientNotice, barberNotice]) {
    assert.equal(reply.status, 200);
    assert.match(JSON.stringify(reply.body), /capture_failed/);
  }

  for (const offset of [-1, 0, 1]) {
    const boundary = fixture({
      status: 'accepted_pending_payment',
      captured: false,
    });
    const entry = hold(boundary);
    // Provider time is fixed for the check and is earlier than the fixture DB deadline.
    const atDeadline = createCaptureHandler({
      ...config,
      provider,
      now: () => providerExpiry * 1000 + offset,
    });
    const response = await call(atDeadline, { paymentId: boundary.payment });
    assert.equal(response.status, offset < 0 ? 200 : 409);
    assert.equal(entry.charges, offset < 0 ? 1 : 0);
    assert.equal(
      stored(boundary).payment,
      offset < 0 ? 'captured' : 'capture_failed',
    );
  }
  console.log(
    'PASS Confirmed provider capture failure kept the booking recoverable and notified both owners. Capture closed at the exact provider deadline.',
  );

  for (const outcome of ['declined', 'expired', 'cancelled']) {
    const pending = { request: randomUUID(), payment: randomUUID() };
    const deadline =
      outcome === 'expired'
        ? "now()-interval '1 second'"
        : "now()+interval '1 hour'";
    sql(`begin;
      insert into public.booking_requests (id,client_id,barber_id,booking_type,status,scheduled_for,expires_at)
        values (${q(pending.request)},${q(users.clientA)},${q(users.barberA)},'scheduled','pending',now()+interval '1 day',${deadline});
      insert into public.payments (id,booking_request_id,status,gross_cents,commission_cents,barber_net_cents,
        refunded_cents,stripe_payment_intent_id,authorisation_expires_at,request_authorised_at)
        values (${q(pending.payment)},${q(pending.request)},'authorised',4503,900,3603,0,
          ${q('pi_Invariants' + pending.payment.replaceAll('-', ''))},now()+interval '1 day',now());
      commit;`);
    const entry = hold(pending);
    let result;
    if (outcome === 'declined')
      result = await rpc(
        'decline_booking_request',
        { p_barber_id: users.barberA, p_request_id: pending.request },
        service,
      );
    else if (outcome === 'cancelled')
      result = await rpc(
        'cancel_booking_request',
        { p_request_id: pending.request },
        tokens.clientA,
      );
    else {
      result = await post(
        '/functions/v1/expire-booking-request',
        { requestId: pending.request },
        service,
      );
    }
    assert.equal(result.status, 200, outcome);
    const replies = await Promise.all(
      Array.from({ length: 4 }, () =>
        call(sweep, { requestId: pending.request }),
      ),
    );
    assert.ok(replies.every((response) => response.ok));
    assertRawBody(
      stored(pending),
      {
        request: outcome,
        payment: 'authorisation_cancelled',
        cents,
        booking: null,
        charge: null,
        fee: null,
        history: 0,
        notices: 0,
        audit: 1,
      },
      'Terminal request settled its hold',
    );
    assert.equal(entry.releases, 1);
    assert.equal(entry.charges, 0);
    assert.equal(entry.intent.amount_capturable, 0);
  }
  console.log(
    'PASS Decline, expiry and cancellation released one hold each after repeated worker calls. Accepted holds captured once.',
  );

  const [account] = captures;
  const eventId = 'evt_Invariants' + randomUUID().replaceAll('-', '');
  const payload = JSON.stringify({
    id: eventId,
    type: 'payment_intent.succeeded',
    livemode: false,
    data: { object: { id: account.intent.id, object: 'payment_intent' } },
  });
  const signed = stripe.webhooks.generateTestHeaderString({ payload, secret });
  const send = (signature) =>
    webhook(
      new Request('http://localhost/stripe-webhook', {
        method: 'POST',
        headers: { 'Stripe-Signature': signature },
        body: payload,
      }),
    );
  assert.equal((await send('invalid')).status, 400);
  const receiptCount = () =>
    sql(
      `select count(*) from private.stripe_financial_events where event_id=${q(eventId)}`,
    );
  assert.equal(receiptCount(), '0');
  assert.ok(
    (await Promise.all(Array.from({ length: 5 }, () => send(signed)))).every(
      (reply) => reply.ok,
    ),
  );
  assert.equal(receiptCount(), '1');
  const previous = stored(account.book);
  assert.equal((await call(financial.sweep, {})).status, 200);
  assert.equal((await send(signed)).status, 200);
  assert.equal((await call(financial.sweep, {})).status, 200);
  assertRawBody(
    stored(account.book),
    previous,
    'Verified duplicate webhook has no extra capture effect',
  );
  assert.equal(account.charges, 1);
  assert.equal(receiptCount(), '1');
  console.log(
    'PASS Invalid webhook signature wrote nothing. Parallel signed replay produced one receipt and no extra payment, notice or booking transition.',
  );

  const bookingId = account.book.id;
  let refunds = 0;
  const cancel = createCancellationHandler({
    ...config,
    anonKey: stack.ANON_KEY,
    provider: async (job) => {
      assert.equal(job.bookingId, bookingId);
      assert.equal(job.chargeId, account.intent.latest_charge.id);
      assert.deepEqual([job.capturedCents, job.refundCents], [4503, 3378]);
      refunds++;
      return {
        id: 're_CaptureLifecycle' + randomUUID().replaceAll('-', ''),
        status: 'succeeded',
      };
    },
  });
  const preview = await call(
    cancel,
    { bookingId, preview: true },
    tokens.clientA,
  );
  assert.equal(preview.status, 200);
  const { reviewToken } = await preview.json();
  const refund = await call(cancel, { bookingId, reviewToken }, tokens.clientA);
  assert.equal(refund.status, 200);
  assert.equal((await refund.json()).refundStatus, 'succeeded');
  assert.equal(refunds, 1);
  assert.equal(
    (await call(handler, { paymentId: account.book.payment })).status,
    409,
  );
  assert.equal((await send(signed)).status, 200);
  assert.equal((await call(financial.sweep, {})).status, 200);
  const refunded = stored(account.book);
  assert.deepEqual(
    [refunded.booking, refunded.payment, refunded.history],
    ['cancelled', 'partially_refunded', 1],
  );
  assert.equal(
    sql(`select jsonb_build_array(p.refunded_cents,
      (select count(*) from private.stripe_refund_mappings m where m.payment_id=p.id))
      from public.payments p where p.id=${q(account.book.payment)}`),
    '[3378, 1]',
  );
  assert.equal(account.charges, 1);
  console.log(
    'PASS Captured booking carried its original Stripe identity into cancellation. Capture and webhook replay left one charge and the same refund.',
  );
} finally {
  globalThis.fetch = localFetch;
}
