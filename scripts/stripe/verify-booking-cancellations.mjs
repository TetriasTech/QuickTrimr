import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import Stripe from 'stripe';

import { createFinancialProvider } from '../../supabase/functions/stripe-webhook/financial-events.ts';
import { createFinancialWorker } from '../../supabase/functions/stripe-webhook/financial-worker.ts';
import { createStripeWebhookHandler } from '../../supabase/functions/stripe-webhook/handler.ts';
import { apiJson, assertRawBody, makeUsers } from '../db/api-test-helpers.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';
import { localStatus } from '../db/local-api.mjs';
import { projectId as defaultProjectId } from '../db/local.mjs';
import { queryLocal } from '../db/verify.mjs';

const key = process.env.STRIPE_SECRET_KEY ?? '';
const account = process.env.STRIPE_CONNECT_SANDBOX_ACCOUNT_ID ?? '';
assert.ok(
  /^(sk|rk)_test_[A-Za-z0-9]+$/.test(key) &&
    /^acct_[A-Za-z0-9]+$/.test(account),
);
const stripe = new Stripe(key, { maxNetworkRetries: 0, telemetry: false });
async function sanitized(call) {
  try {
    return await call();
  } catch {
    throw new Error('Sandbox API call failed. Provider details suppressed.');
  }
}
assert.ok(
  (await sanitized(() => stripe.accounts.retrieveCurrent())).id === account,
);
const workdir = process.env.QUICKTRIMR_BARBER_CANCEL_TEST_DIR;
const projectId = workdir ? 'quicktrimr_barber_cancel_test' : defaultProjectId;
if (workdir) {
  const config = readFileSync(resolve(workdir, 'supabase/config.toml'), 'utf8');
  assert.match(config, /^project_id = "quicktrimr_barber_cancel_test"$/m);
  assert.match(config, /^port = 59321$/m);
}
const stack = localStatus(workdir ? { workdir, port: 59321 } : {});
const sql = (text) => queryLocal(text, projectId);
const { users, tokens } = await makeUsers(stack, {
  adversarialMetadata: true,
});
const serviceToken = stack.SERVICE_ROLE_KEY;
const barber = q(users.barberA);
const client = q(users.clientA);
const address = randomUUID();
const category = randomUUID();
const service = randomUUID();
const point = "'SRID=4326;POINT(145.2 -38.2)'::extensions.geography";
const requests = [];
const tracked = new Set();
const scheduler = 'quicktrimr.booking_cancellation_refunds';
let installed = false;
let ownsCredential = false;
const pass = (message) => console.log('PASS ' + message);
const post = (path, token, input) =>
  apiJson(stack, path, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });
const edge = (name, token, input) =>
  post('/functions/v1/' + name, token, input);
const rpc = (name, token, input) => post('/rest/v1/rpc/' + name, token, input);

async function retryProvider(action) {
  let response = await action();
  for (let attempt = 0; attempt < 2 && response.status === 502; attempt++) {
    await delay(500);
    response = await action();
  }
  return response;
}

async function draft(bookingType, leadHours) {
  const reply = await edge('create-booking-request', tokens.clientA, {
    bookingType,
    barberId: users.barberA,
    serviceCategoryId: category,
    clientAddressId: address,
    ...(bookingType === 'scheduled'
      ? {
          scheduledFor: new Date(
            Date.now() + leadHours * 3_600_000 + requests.length * 60_000,
          ).toISOString(),
        }
      : {}),
  });
  assert.equal(reply.status, 200, 'Synthetic request creation.');
  const requestId = reply.body.id;
  requests.push(requestId);
  return requestId;
}

async function fixture({
  accept = true,
  type = 'scheduled',
  leadHours = 24,
  paymentMethod = 'pm_card_visa',
  capture = true,
} = {}) {
  const requestId = await draft(type, leadHours);
  const prepared = await retryProvider(() =>
    edge('create-payment-authorisation', tokens.clientA, {
      bookingRequestId: requestId,
      operation: 'prepare',
    }),
  );
  assert.equal(prepared.status, 200, 'Sandbox authorisation prepare.');
  const paymentId = prepared.body.paymentId;
  const intentId = sql(
    `select stripe_payment_intent_id from public.payments where id=${q(paymentId)}`,
  );
  assert.match(intentId, /^pi_[A-Za-z0-9]+$/);
  tracked.add(intentId);
  const hold = await sanitized(() =>
    stripe.paymentIntents.confirm(
      intentId,
      {
        payment_method: paymentMethod,
        return_url: 'quicktrimr://stripe-redirect',
      },
      { idempotencyKey: 'quicktrimr:cancel-qa-authorise:' + paymentId },
    ),
  );
  assert.equal(hold.status, 'requires_capture');
  const verify = () =>
    edge('create-payment-authorisation', tokens.clientA, {
      bookingRequestId: requestId,
      operation: 'verify',
    });
  const verified = await retryProvider(verify);
  assert.equal(verified.status, 200, 'Sandbox authorisation verify.');
  if (!accept) return { requestId, paymentId, intentId };
  const accepted = await rpc('accept_booking_request', serviceToken, {
    p_request_id: requestId,
    p_barber_id: users.barberA,
  });
  assert.equal(accepted.status, 200, 'Actual barber acceptance.');
  if (capture)
    assert.equal(
      (await edge('capture-authorised-payment', serviceToken, { paymentId }))
        .status,
      200,
    );
  return { requestId, paymentId, intentId, bookingId: accepted.body.bookingId };
}
function localSqlInput(statement) {
  const result = spawnSync(
    'docker',
    [
      'exec',
      '-i',
      `supabase_db_${projectId}`,
      'psql',
      '-X',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-q',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    { input: statement, encoding: 'utf8' },
  );
  assert.equal(
    result.status,
    0,
    'Local scheduler setup failed. Details suppressed.',
  );
}

const preview = (fixture, token = tokens.clientA) =>
  edge('cancel-booking', token, {
    bookingId: fixture.bookingId,
    preview: true,
  });
const confirm = (fixture, token, extra = {}) =>
  edge('cancel-booking', token, { bookingId: fixture.bookingId, ...extra });
async function cancel(fixture, token = tokens.clientA, extra = {}) {
  const quote = await preview(fixture, token);
  if (quote.status !== 200) return quote;
  return confirm(fixture, token, {
    reviewToken: quote.body.reviewToken,
    ...extra,
  });
}
const sweep = (fixture, token = serviceToken) =>
  edge('cancel-booking/sweep', token, { bookingId: fixture.bookingId });

async function deliverRefundFailure(refund) {
  // Ephemeral local signer and production handler, with real Supabase
  // receipts and verified reads from the Stripe test account.
  const secret = 'whsec_' + randomUUID().replaceAll('-', '');
  const webhook = createStripeWebhookHandler({
    secrets: [secret],
    platformId: account,
    refresh: async () => {
      throw new Error('Unexpected Connect event.');
    },
    financial: createFinancialWorker({
      supabaseUrl: stack.API_URL,
      serviceRoleKey: serviceToken,
      provider: createFinancialProvider(key, account),
    }),
  });
  const event = JSON.stringify({
    id: 'evt_CancelQA' + randomUUID().replaceAll('-', ''),
    type: 'refund.failed',
    livemode: false,
    data: {
      object: { id: refund.id, object: 'refund', charge: refund.charge },
    },
  });
  const signature = stripe.webhooks.generateTestHeaderString({
    payload: event,
    secret,
  });
  const send = (body) =>
    webhook(
      new Request(stack.API_URL + '/functions/v1/stripe-webhook', {
        method: 'POST',
        body,
        headers: { 'stripe-signature': signature },
      }),
    );
  assert.equal((await send(event + ' ')).status, 400);
  const receipt = await send(event);
  assert.equal(receipt.status, 200);
  assertRawBody(
    await receipt.json(),
    { received: true },
    'Accepted signed refund failure',
  );
  assertRawBody(
    await (await send(event)).json(),
    { received: true, duplicate: true },
    'Duplicate signed refund failure',
  );
  return () =>
    webhook(
      new Request(stack.API_URL + '/functions/v1/stripe-webhook/sweep', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + serviceToken },
        body: '{}',
      }),
    );
}

function state(fixture) {
  return JSON.parse(
    sql(`select jsonb_build_object(
    'booking',b.status,'payment',p.status,'refunded',p.refunded_cents,'gross',p.gross_cents,
    'earning',e.status,'entitlement',e.barber_net_cents,'commission',e.commission_cents,
    'fee',p.processing_fee_cents,'afterProcessing',(select (new_value->>'platformAfterProcessingCents')::integer
      from public.audit_logs where entity_id=b.id and action='booking.cancelled'),
    'refundStatus',c.status,'history',(select count(*) from public.booking_status_history
      where booking_id=b.id and to_status='cancelled'),
    'offences',(select count(*) from public.barber_reliability_events
      where booking_id=b.id and cancellation_offence),
    'review',(select count(*) from private.stripe_payment_reviews
      where payment_id=p.id and source='cancellation_refund_failed'))
    from public.bookings b join public.payments p on p.booking_id=b.id
    join public.barber_earnings e on e.booking_id=b.id
    left join private.booking_cancellations c on c.booking_id=b.id
    where b.id=${q(fixture.bookingId)}`),
  );
}

async function stripeRefunds(fixture) {
  const intent = await sanitized(() =>
    stripe.paymentIntents.retrieve(fixture.intentId),
  );
  assert.equal(intent.livemode, false);
  return (
    await sanitized(() => stripe.refunds.list({ charge: intent.latest_charge }))
  ).data;
}

async function assertSettled(fixture, refund, inconvenience, offences) {
  const current = state(fixture);
  assert.equal(current.booking, 'cancelled');
  assert.equal(current.refunded, refund);
  assert.equal(current.earning, inconvenience === 0 ? 'reversed' : 'available');
  assert.equal(current.entitlement, inconvenience);
  assert.equal(current.commission, 0);
  assert.equal(current.history, 1);
  assert.equal(current.offences, offences);
  assert.equal(current.refundStatus, 'succeeded');
  assert.ok(
    Number.isInteger(current.fee),
    'Expect verified Stripe processing fee.',
  );
  assert.equal(current.afterProcessing, -current.fee);
  assert.equal(
    refund + inconvenience + current.fee + current.afterProcessing,
    current.gross,
  );
  const refunds = await stripeRefunds(fixture);
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].status, 'succeeded');
  assert.equal(refunds[0].amount, refund);
}

try {
  sql(`begin;
    insert into public.profiles(id,role,verification_status,onboarding_completed_at)
      values(${client},'client','not_started',now()),(${q(users.clientB)},'client','not_started',now()),
      (${barber},'barber','verified',now()),(${q(users.barberB)},'barber','not_started',now());
    insert into public.client_profiles(id,display_name,mobile) values(${client},'QA Cancellation Client','+61400000000'),
      (${q(users.clientB)},'QA Cancellation Client B','+61400000001');
    insert into public.barber_profiles(id,display_name,service_area, service_radius_km)
      values(${barber},'QA Cancellation Barber',${point},10);
    insert into private.stripe_connect_accounts(barber_id,platform_account_id,stripe_account_id,account_status,charges_enabled,payouts_enabled)
      values(${barber},'acct_LocalFixturePlatform',${q('acct_CancelQA' + service.replaceAll('-', ''))},'verified',true,true);
    insert into public.service_categories(id,slug,display_name,description,display_order,min_price_cents,max_price_cents)
      values(${q(category)},${q('cancellation-qa-' + category)},'Synthetic QA Haircut','Local capture verification',0,2000,15000);
    insert into public.barber_services(id,barber_id,service_category_id,price_cents)
      values(${q(service)},${barber},${q(category)},4503);
    insert into public.client_addresses(id,client_id,location,directory_id,label,line1,suburb,state,postcode,unit,access_notes)
      values (${q(address)},${client},${point},'synthetic-cancel-qa','QA Address','Synthetic street','Carlton','VIC','3053','','');
    commit;`);

  const pending = await fixture({ accept: false });
  assert.equal(
    (
      await rpc('cancel_booking_request', tokens.barberA, {
        p_request_id: pending.requestId,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await rpc('cancel_booking_request', tokens.clientB, {
        p_request_id: pending.requestId,
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await rpc('cancel_booking_request', tokens.clientA, {
        p_request_id: pending.requestId,
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await edge('capture-authorised-payment/sweep', serviceToken, {
        requestId: pending.requestId,
      })
    ).status,
    200,
  );
  const released = await sanitized(() =>
    stripe.paymentIntents.retrieve(pending.intentId),
  );
  assert.equal(released.status, 'canceled');
  assert.equal(released.amount_received, 0);
  assert.equal(
    sql(
      `select reason from public.audit_logs where entity_id=${q(pending.requestId)} and action='booking_request.cancelled'`,
    ),
    'RULE-CANCEL-01',
  );
  pass(
    'Client-only pending-request cancellation released the test hold with zero capture and recorded the rule.',
  );

  const unpaid = await fixture({ capture: false });
  assert.equal((await cancel(unpaid)).status, 409);
  assert.equal((await cancel(unpaid, tokens.barberA)).status, 409);
  assert.equal(
    sql(`select status from public.bookings where id=${q(unpaid.bookingId)}`),
    'accepted_pending_payment',
  );
  pass(
    'Both participants were denied cancellation of an accepted unpaid booking. Payment recovery remained open.',
  );

  const early = await fixture();
  const earlyQuote = await preview(early);
  assert.equal(earlyQuote.status, 200);
  assert.deepEqual(Object.keys(earlyQuote.body).sort(), [
    'bookingId',
    'bookingType',
    'capturedCents',
    'evaluatedAtMs',
    'lateCancellationHours',
    'refundPct',
    'reviewToken',
    'scheduledAtMs',
  ]);
  assert.equal((await preview(early, tokens.clientB)).status, 403);
  const earlyBarberQuote = await preview(early, tokens.barberA);
  assert.equal(earlyBarberQuote.status, 200);
  assert.equal(earlyBarberQuote.body.recordsReliabilityOffence, false);
  assert.equal(earlyBarberQuote.body.ruleApplied, 'RULE-CANCEL-02');
  assert.equal((await confirm(early, tokens.barberA)).status, 422);
  assert.equal((await preview(early, tokens.barberB)).status, 403);
  assert.equal((await confirm(early, tokens.clientA)).status, 422);
  assert.equal((await stripeRefunds(early)).length, 0);
  const reviewed = { reviewToken: earlyQuote.body.reviewToken };
  const originalTime = sql(
    `select scheduled_for from public.booking_requests where id=${q(early.requestId)}`,
  );
  // Move this disposable fixture across the cutoff without changing server time
  // or the saved policy. Restore its appointment before the original race test.
  function setFixtureAppointment(instant) {
    sql(`begin; alter table public.booking_requests disable trigger request_intent_immutable;
      update public.booking_requests set scheduled_for=${q(instant)} where id=${q(early.requestId)};
      alter table public.booking_requests enable trigger request_intent_immutable; commit;`);
  }
  setFixtureAppointment(new Date(Date.now() + 6 * 3_600_000).toISOString());
  try {
    assertRawBody(
      (
        await confirm(early, tokens.barberA, {
          reviewToken: earlyBarberQuote.body.reviewToken,
        })
      ).body,
      { error: 'review_changed' },
      'Reject an outside-window barber review after crossing the saved cutoff',
    );
    assertRawBody(
      (await confirm(early, tokens.clientA, reviewed)).body,
      { error: 'review_changed' },
      'Reject the older full refund quote inside the late window',
    );
    const latest = await preview(early);
    assert.equal(latest.status, 200);
    assert.notEqual(latest.body.reviewToken, reviewed.reviewToken);
    assert.equal((await stripeRefunds(early)).length, 0);
  } finally {
    setFixtureAppointment(originalTime);
  }
  sql(
    `update public.bookings set status='completed_by_barber' where id=${q(early.bookingId)};`,
  );
  try {
    assertRawBody(
      (
        await confirm(early, tokens.barberA, {
          reviewToken: earlyBarberQuote.body.reviewToken,
        })
      ).body,
      { error: 'booking_not_cancellable' },
      'The barber confirmation also rejects a booking that reached completion',
    );
    const staleBooking = await confirm(early, tokens.clientA, reviewed);
    assert.equal(staleBooking.status, 409);
    assertRawBody(
      staleBooking.body,
      { error: 'booking_not_cancellable' },
      'Reject confirmation after completion begins',
    );
    assert.equal((await stripeRefunds(early)).length, 0);
  } finally {
    sql(
      `update public.bookings set status='paid_confirmed' where id=${q(early.bookingId)};`,
    );
  }
  pass(
    'Cancellation requires a quote for the owning client. A changed refund or completed booking rejects the old confirmation before Stripe is called.',
  );
  assert.equal((await cancel(early, null)).status, 401);
  assert.equal((await cancel(early, tokens.clientB)).status, 403);
  assert.equal((await cancel(early, tokens.barberB)).status, 403);
  assert.equal((await sweep(early, tokens.clientA)).status, 403);
  const invalid = await edge('cancel-booking', tokens.clientA, {
    bookingId: 'invalid',
  });
  assert.equal(invalid.status, 422);
  assert.ok(invalid.body.fields.bookingId);
  for (const token of [
    tokens.clientA,
    tokens.barberA,
    tokens.clientB,
    tokens.barberB,
  ]) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const result = await apiJson(
        stack,
        '/rest/v1/booking_cancellations',
        token,
        {
          method,
          ...(['POST', 'PATCH'].includes(method) ? { body: '{}' } : {}),
        },
      );
      assert.equal(result.status, 404);
    }
    assert.equal(
      (
        await rpc('read_booking_cancellation_terms', token, {
          p_booking_id: early.bookingId,
          p_actor_id: users.clientA,
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await rpc('review_barber_booking_cancellation', token, {
          p_booking_id: early.bookingId,
          p_actor_id: users.barberA,
        })
      ).status,
      403,
    );
  }
  pass(
    'API rejected missing auth, unrelated users, internal worker access, invalid identifiers and all private-table CRUD.',
  );

  for (const [index, actor] of ['clientA', 'barberA'].entries()) {
    const current = index === 0 ? early : await fixture();
    const terms =
      actor === 'clientA'
        ? { reviewToken: earlyQuote.body.reviewToken }
        : {
            reviewToken: (await preview(current, tokens.barberA)).body
              .reviewToken,
          };
    const attempts = await Promise.all(
      Array.from({ length: 8 }, () => confirm(current, tokens[actor], terms)),
    );
    const winner = attempts.find(({ status }) => status === 200);
    assert.equal(attempts.filter(({ status }) => status === 409).length, 7);
    assert.equal(winner.body.ruleApplied, 'RULE-CANCEL-02');
    await assertSettled(current, 4503, 0, 0);
  }
  pass(
    'Two eight-way cancellation races each issued one full Stripe refund, one history row and no early Scheduled offence.',
  );

  const late = await fixture({ leadHours: 6 });
  assertRawBody(
    (
      await confirm(late, tokens.clientA, {
        reviewToken: earlyQuote.body.reviewToken,
      })
    ).body,
    { error: 'review_changed' },
    'Reject a token from another booking',
  );
  assert.equal((await stripeRefunds(late)).length, 0);
  const cancelled = await cancel(late, tokens.clientA, {
    refundCents: 1,
    userId: users.barberA,
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.ruleApplied, 'RULE-CANCEL-03');
  await assertSettled(late, 3378, 1125, 0);
  const view = await rpc('get_client_booking_request', tokens.clientA, {
    p_request_id: late.requestId,
  });
  assertRawBody(
    view.body.booking,
    {
      id: late.bookingId,
      status: 'cancelled',
      cancellation: cancelled.body,
    },
    'Owner reads the same recorded cancellation after refresh',
  );
  assert.equal(
    (
      await rpc('get_client_booking_request', tokens.clientB, {
        p_request_id: late.requestId,
      })
    ).body,
    null,
  );
  pass(
    'Late Scheduled client cancellation ignored crafted identity and amount, refunded 3378 of 4503 cents and released only the 1125-cent inconvenience entitlement.',
  );

  const barberLate = await fixture({ leadHours: 6 });
  const barberQuote = await preview(barberLate, tokens.barberA);
  assert.equal(barberQuote.status, 200);
  assert.equal(barberQuote.body.reliability.level, 'watch');
  assert.equal(barberQuote.body.refundCents, 4503);
  assert.equal(barberQuote.body.barberInconvenienceCents, 0);
  assert.equal((await stripeRefunds(barberLate)).length, 0);
  const barberCancelled = await confirm(barberLate, tokens.barberA, {
    reviewToken: barberQuote.body.reviewToken,
  });
  assert.equal(barberCancelled.body.reliability?.level, 'watch');
  assert.equal(barberCancelled.status, 200);
  assert.equal(barberCancelled.body.ruleApplied, 'RULE-CANCEL-04');
  assert.equal((await cancel(barberLate, tokens.barberA)).status, 409);
  await assertSettled(barberLate, 4503, 0, 1);
  pass(
    'Late Scheduled barber cancellation refunded all captured cents and recorded one offence across replay.',
  );

  sql(`insert into public.available_now_sessions(barber_id,location,status,location_source,radius_km,available_until)
    values(${barber},${point},'active','manual',10,now()+interval '1 hour');`);
  const immediate = await fixture({ type: 'available_now' });
  assert.equal((await cancel(immediate)).status, 200);
  await assertSettled(immediate, 2252, 2251, 0);
  pass(
    'Available Now client cancellation rounded the refund up to 2252 and retained the 2251-cent remainder for the barber.',
  );

  const lateFailure = await fixture({
    leadHours: 6,
    paymentMethod: 'pm_card_refundFail',
  });
  const acceptedFailure = await cancel(lateFailure);
  assert.equal(acceptedFailure.status, 200);
  assert.equal(acceptedFailure.body.refundStatus, 'succeeded');
  assert.equal(state(lateFailure).earning, 'available');

  const delayed = await fixture({
    leadHours: 6,
    paymentMethod: 'pm_card_pendingRefund',
  });
  const delayedResult = await cancel(delayed);
  assert.equal(delayedResult.status, 200);
  assert.equal(delayedResult.body.refundStatus, 'pending');
  assert.equal(state(delayed).booking, 'cancelled');
  assert.equal(state(delayed).earning, 'pending');
  const delayedRefunds = await stripeRefunds(delayed);
  assert.equal(delayedRefunds.length, 1);
  assert.equal(delayedRefunds[0].status, 'pending');
  const disputeId = randomUUID();
  sql(`insert into public.disputes(id,booking_id,status)
    values(${q(disputeId)},${q(delayed.bookingId)},'open');`);

  localSqlInput('create extension if not exists pg_cron;');
  assert.equal(
    sql(`select count(*) from cron.job where jobname=${q(scheduler)}`),
    '0',
  );
  if (
    sql(
      "select count(*) from vault.secrets where name='stripe_financial_worker_jwt'",
    ) === '0'
  ) {
    localSqlInput(
      `select vault.create_secret(${q(serviceToken)},'stripe_financial_worker_jwt');`,
    );
    ownsCredential = true;
  }
  // Make the pending fixture due so the real schedule reconciles it after the caller disconnects.
  sql(`update private.booking_cancellations set due_at=now()
    where booking_id=${q(delayed.bookingId)};`);
  localSqlInput(
    readFileSync(
      new URL(
        '../../supabase/operations/booking-cancellation-refunds.sql',
        import.meta.url,
      ),
      'utf8',
    ).replace(
      'supabase_kong_quicktrimr:8000',
      `supabase_kong_${projectId}:8000`,
    ),
  );
  installed = true;
  const window = performance.now() + 240_000;
  while (
    state(delayed).refundStatus === 'pending' &&
    performance.now() < window
  )
    await delay(4000);
  assert.equal(state(delayed).refundStatus, 'succeeded');
  assert.equal(state(delayed).earning, 'pending');
  const earningId = sql(
    `select id from public.barber_earnings where booking_id=${q(delayed.bookingId)}`,
  );
  assert.equal(
    (await edge('release-barber-earning', serviceToken, { earningId })).status,
    409,
  );
  sql(
    `update public.disputes set status='resolved_operational' where id=${q(disputeId)};`,
  );
  assert.equal(
    (await edge('release-barber-earning', serviceToken, { earningId })).status,
    200,
  );
  await assertSettled(delayed, 3378, 1125, 0);
  pass(
    'A pending Stripe refund ended the booking immediately and reconciled via pg_cron after disconnect. An open dispute held the adjusted earning until resolution.',
  );

  const failureDeadline = performance.now() + 240_000;
  let failedRefund;
  do {
    [failedRefund] = await stripeRefunds(lateFailure);
    if (failedRefund.status === 'failed') break;
    await delay(8000);
  } while (performance.now() < failureDeadline);
  assert.equal(failedRefund.status, 'failed');
  const sweepRefundEvent = await deliverRefundFailure(failedRefund);
  const eventDeadline = performance.now() + 90_000;
  while (
    state(lateFailure).refundStatus !== 'failed' &&
    performance.now() < eventDeadline
  ) {
    assert.equal((await sweepRefundEvent()).status, 200);
    if (state(lateFailure).refundStatus !== 'failed') await delay(2000);
  }
  const failure = state(lateFailure);
  assert.equal(failure.booking, 'cancelled');
  assert.equal(failure.refundStatus, 'failed');
  assert.equal(failure.earning, 'pending');
  assert.equal(failure.refunded, 0);
  assert.equal(failure.review, 1);
  assert.equal(failure.history, 1);
  assert.equal((await sweep(lateFailure)).status, 200);
  assert.equal((await stripeRefunds(lateFailure)).length, 1);
  pass(
    'Stripe reported failure after success. The signed webhook reversed refund accounting, restored the earning hold, and created one review across replay.',
  );

  const penaltyFree = await fixture({ leadHours: 48 });
  const penaltyFreeReceipt = await cancel(penaltyFree, tokens.barberA);
  assert.equal(penaltyFreeReceipt.status, 200);
  assert.equal(penaltyFreeReceipt.body.recordsReliabilityOffence, false);
  assert.equal(penaltyFreeReceipt.body.reliability.level, 'watch');
  await assertSettled(penaltyFree, 4503, 0, 0);

  const race = await fixture({ leadHours: 6 });
  const oldReview = await preview(race, tokens.barberA);
  assert.equal(oldReview.body.reliability.level, 'limited');
  // A different confirmed cancellation changes the result before the first
  // booking is confirmed. The original review must have no money or state effect.
  const secondOffence = await fixture({ leadHours: 5 });
  assert.equal(
    (await cancel(secondOffence, tokens.barberA)).body.reliability.level,
    'limited',
  );
  const stale = await confirm(race, tokens.barberA, {
    reviewToken: oldReview.body.reviewToken,
  });
  assertRawBody(
    stale.body,
    { error: 'review_changed' },
    'Stale barber standing review',
  );
  assert.equal(stale.status, 409);
  assert.equal(state(race).booking, 'paid_confirmed');
  assert.equal(state(race).offences, 0);
  assert.equal((await stripeRefunds(race)).length, 0);

  const fresh = await preview(race, tokens.barberA);
  assert.equal(fresh.body.reliability.level, 'restricted');
  assert.equal(fresh.body.reliability.suspensionReviewEligible, false);
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      confirm(race, tokens.barberA, {
        reviewToken: fresh.body.reviewToken,
        refundCents: 1,
        userId: users.barberB,
      }),
    ),
  );
  assert.deepEqual(
    results.map((response) => response.status).sort(),
    [200, 409, 409, 409],
  );
  const saved = results.find((response) => response.status === 200).body;
  assert.equal(saved.reliability.level, fresh.body.reliability.level);
  await assertSettled(race, 4503, 0, 1);
  const readBarberStatus = (token) =>
    rpc('get_barber_booking_status', token, { p_booking_id: race.bookingId });
  assertRawBody(
    (await readBarberStatus(tokens.barberA)).body.cancellation,
    { ...saved, refundStatus: 'succeeded' },
    'Owner receipt after refresh',
  );
  assert.equal((await readBarberStatus(tokens.barberB)).body, null);
  assert.equal((await readBarberStatus(tokens.clientA)).body, null);
  const clientView = await rpc('get_client_booking_request', tokens.clientA, {
    p_request_id: race.requestId,
  });
  assert.ok(
    !Object.hasOwn(clientView.body.booking.cancellation, 'reliability'),
  );

  const fourth = await fixture({ leadHours: 7 });
  const fourthReview = await preview(fourth, tokens.barberA);
  assert.equal(fourthReview.body.reliability.level, 'restricted');
  assert.equal(fourthReview.body.reliability.suspensionReviewEligible, true);
  assert.equal(fourthReview.body.reliability.requiresHumanReinstatement, false);
  assert.equal((await cancel(fourth, tokens.barberA)).status, 200);
  await assertSettled(fourth, 4503, 0, 1);
  pass(
    'Barber previews match actual Watch, Limited and Restricted standing. Early cancellation adds no offence; fourth offence triggers human review. Stale review and four concurrent confirmations prove one refund and one offence, with an owner-only durable receipt.',
  );
} finally {
  if (installed)
    sql(
      `select cron.unschedule(jobid) from cron.job where jobname=${q(scheduler)};`,
    );
  if (ownsCredential)
    sql("delete from vault.secrets where name='stripe_financial_worker_jwt';");
  for (const id of tracked) {
    const intent = await sanitized(() => stripe.paymentIntents.retrieve(id));
    assert.equal(intent.livemode, false);
    if (intent.status === 'requires_capture')
      await sanitized(() =>
        stripe.paymentIntents.cancel(
          id,
          {},
          { idempotencyKey: 'quicktrimr:cancel-qa-release:' + id },
        ),
      );
  }
  if (requests.length)
    sql(`update public.booking_requests set status='cancelled'
    where id in (${requests.map(q).join(',')}) and status='pending';`);
  sql(`update public.client_addresses set archived_at=now() where id=${q(address)};
    update public.available_now_sessions set status='cancelled' where barber_id=${barber} and status in ('active','busy');
    update public.barber_services set archived_at=now() where id=${q(service)};
    update public.service_categories set archived_at=now() where id=${q(category)};`);
  for (const id of Object.values(users))
    await apiJson(stack, '/auth/v1/admin/users/' + id, serviceToken, {
      method: 'DELETE',
      body: '{"should_soft_delete":true}',
    });
}
