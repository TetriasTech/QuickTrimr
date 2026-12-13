import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

import Stripe from 'stripe';

import { apiRequest, makeUsers } from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';
import { localStatus } from './local-api.mjs';
import { queryLocal } from './verify.mjs';

const [workdir, logFile] = process.argv.slice(2);
const project = 'quicktrimr_logging_test';
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_logging_test"$/m,
);
assert.ok(logFile, 'Supply the isolated Edge Runtime log file.');
const stack = localStatus({ workdir, port: 61321 });
const key = process.env.STRIPE_SECRET_KEY ?? '';
const sandbox = process.env.STRIPE_CONNECT_SANDBOX_ACCOUNT_ID ?? '';
assert.ok(
  /^(sk|rk)_test_[A-Za-z0-9]+$/.test(key) &&
    /^acct_[A-Za-z0-9]+$/.test(sandbox),
);
const stripe = new Stripe(key, { maxNetworkRetries: 0, telemetry: false });
const provider = async (operation) => {
  try {
    return await operation();
  } catch {
    throw new Error('Sandbox API call failed. Provider details suppressed.');
  }
};
assert.equal(
  (await provider(() => stripe.accounts.retrieveCurrent())).id === sandbox,
  true,
  'Use the configured Stripe test account.',
);
const sql = (statement) => queryLocal(statement, project);
const { users, tokens } = await makeUsers(stack, { additional: ['admin'] });
const client = q(users.clientA);
const barber = q(users.barberA);
const address = randomUUID();
const category = randomUUID();
const service = randomUUID();
const point = "'SRID=4326;POINT(145.2 -38.2)'::extensions.geography";
const traceHeader = 'x-quicktrimr-correlation-id';
const receiptHeader = 'x-quicktrimr-log-receipt';
const forged = randomUUID();
const serviceToken = stack.SERVICE_ROLE_KEY;

const post = (kind, name, token, body, headers = {}) =>
  apiRequest(stack, `/${kind}/${name}`, token, {
    method: 'POST',
    body: JSON.stringify(body),
    headers,
  });
const edge = (...args) => post('functions/v1', ...args);
const rpc = (...args) => post('rest/v1/rpc', ...args);
const checked = async (response, expected, label) => {
  const result = await response;
  assert.equal(result.status, expected, label);
  assert.equal(
    result.headers.has(receiptHeader),
    false,
    'A public response must not expose the receipt.',
  );
  return result.json();
};

sql(`begin;
  insert into public.profiles(id,role,verification_status,onboarding_completed_at) values
    (${client},'client','not_started',now()),(${barber},'barber','verified',now()),
    (${q(users.clientB)},'client','not_started',now()),(${q(users.admin)},'admin','not_started',now());
  insert into public.client_profiles(id,display_name,mobile)
    values(${client},'Synthetic Log Customer','+61491570006'),(${q(users.clientB)},'Other Synthetic User','+61491570007');
  insert into public.barber_profiles(id,display_name,service_area,service_radius_km)
    values(${barber},'Synthetic Log Barber',${point},10);
  insert into private.stripe_connect_accounts(barber_id,platform_account_id,stripe_account_id,account_status,charges_enabled,payouts_enabled)
    values(${barber},'acct_LogFixturePlatform',${q('acct_LogFixture' + service.replaceAll('-', ''))},'verified',true,true);
  insert into public.service_categories(id,slug,display_name,description,display_order,min_price_cents,max_price_cents)
    values(${q(category)},${q('logging-qa-' + category)},'Synthetic Log Haircut','Test only',0,2000,15000);
  insert into public.barber_services(id,barber_id,service_category_id,price_cents)
    values(${q(service)},${barber},${q(category)},4503);
  insert into public.client_addresses(id,client_id,location,directory_id,label,line1,suburb,state,postcode,unit,access_notes)
    values(${q(address)},${client},${point},'synthetic-logging','QA Address','99 Synthetic Log St','Carlton','VIC','3053','','');
  commit;`);

for (const token of [null, tokens.clientA, tokens.barberA, tokens.admin]) {
  const denied = await rpc('read_edge_log_receipt_key', token, {});
  assert.ok(
    [401, 403, 404].includes(denied.status),
    'Only service role can read the receipt key.',
  );
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const table = await apiRequest(stack, '/rest/v1/platform_config', token, {
      method,
      headers: {
        [method === 'GET' ? 'accept-profile' : 'content-profile']: 'private',
      },
      ...(['POST', 'PATCH'].includes(method) ? { body: '{}' } : {}),
    });
    assert.equal(
      table.status,
      406,
      'Internal configuration is outside API-exposed schemas.',
    );
  }
}

let intentId;
try {
  const draft = await checked(
    edge('create-booking-request', tokens.clientA, {
      bookingType: 'scheduled',
      barberId: users.barberA,
      serviceCategoryId: category,
      clientAddressId: address,
      scheduledFor: new Date(Date.now() + 86_400_000).toISOString(),
      notes: '99 Synthetic Log St',
    }),
    200,
    'Synthetic booking request created.',
  );
  const requestId = draft.id;
  const prepared = await checked(
    edge('create-payment-authorisation', tokens.clientA, {
      bookingRequestId: requestId,
      operation: 'prepare',
    }),
    200,
    'Test-mode payment authorisation prepared.',
  );
  const paymentId = prepared.paymentId;
  intentId = sql(
    `select stripe_payment_intent_id from public.payments where id=${q(paymentId)}`,
  );
  assert.match(intentId, /^pi_[A-Za-z0-9]+$/);
  const held = await provider(() =>
    stripe.paymentIntents.confirm(
      intentId,
      {
        payment_method: 'pm_card_visa',
        return_url: 'quicktrimr://stripe-redirect',
      },
      { idempotencyKey: 'quicktrimr:logging-qa-hold:' + paymentId },
    ),
  );
  assert.equal(held.livemode, false);
  assert.equal(held.status, 'requires_capture');
  await checked(
    edge('create-payment-authorisation', tokens.clientA, {
      bookingRequestId: requestId,
      operation: 'verify',
    }),
    200,
    'Test hold verified by the existing Edge function.',
  );

  await checked(
    edge('accept-booking-request', null, { requestId }),
    401,
    'Gateway auth denial.',
  );
  await checked(
    edge('accept-booking-request', tokens.clientA, { requestId }),
    403,
    'Consumer role denied.',
  );
  const badInput = await checked(
    edge('accept-booking-request', tokens.barberA, { requestId: 'bad' }),
    422,
    'Invalid request rejected.',
  );
  assert.equal(typeof badInput.fields.requestId, 'string');
  const accepted = await checked(
    edge(
      'accept-booking-request',
      tokens.barberA,
      { requestId },
      {
        [traceHeader]: forged,
        'x-quicktrimr-log-proof': 'synthetic-forged-proof',
      },
    ),
    200,
    'Real Edge acceptance.',
  );
  const bookingId = accepted.bookingId;
  assert.equal(accepted.bookingStatus, 'paid_confirmed');
  const accounted = await provider(() =>
    stripe.paymentIntents.retrieve(intentId, { expand: ['latest_charge'] }),
  );
  assert.equal(accounted.livemode, false);
  assert.equal(accounted.status, 'succeeded');
  assert.equal(accounted.amount_received, 4503);
  const duplicate = await checked(
    edge('capture-authorised-payment', serviceToken, { paymentId }),
    200,
    'Idempotent capture read.',
  );
  assert.equal(duplicate.idempotent, true);
  const receipts = JSON.parse(
    sql(`select jsonb_build_object(
    'payment', (select status from public.payments where id=${q(paymentId)}),
    'captureEvents', (select count(*) from private.payment_capture_events where payment_id=${q(paymentId)} and outcome='captured'),
    'history', (select count(*) from public.booking_status_history where booking_id=${q(bookingId)} and to_status='paid_confirmed'),
    'audit', (select count(*) from public.audit_logs where entity_id=${q(paymentId)} and action='payment.captured')
  )`),
  );
  assert.deepEqual(receipts, {
    payment: 'captured',
    captureEvents: 1,
    history: 1,
    audit: 1,
  });

  await checked(
    rpc('admin_dashboard_session', tokens.admin, { p_operation: 'open' }),
    200,
    'Open synthetic admin session.',
  );
  const disputed = await checked(
    edge('open-dispute', tokens.admin, {
      bookingId,
      reasonCategory: 'service_not_provided',
      description: '99 Synthetic Log St',
    }),
    200,
    'Signed admin booking transition through the authenticated receipt path.',
  );
  assert.equal(disputed.bookingStatus, 'disputed');

  // Prove that an authenticated action that actually commits cannot obtain
  // the internal receipt merely by supplying a trace header and forged proof.
  const directRequest = randomUUID();
  const directBooking = randomUUID();
  const directPayment = randomUUID();
  const fixtureSuffix = directPayment.replaceAll('-', '');
  sql(`begin;
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for)
    values (${q(directRequest)},${client},${barber},'scheduled','accepted',now());
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
      commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
    values (${q(directBooking)},${q(directRequest)},${client},${barber},'scheduled','paid_confirmed',4503,20,4503,900,3603);
    insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,refunded_cents,
      stripe_payment_intent_id,stripe_charge_id,stripe_balance_transaction_id,processing_fee_cents)
    values (${q(directPayment)},${q(directRequest)},${q(directBooking)},'captured',4503,900,3603,0,
      ${q('pi_LogFixture' + fixtureSuffix)},${q('ch_LogFixture' + fixtureSuffix)},${q('txn_LogFixture' + fixtureSuffix)},100);
    insert into private.payment_capture_events(payment_id,booking_id,outcome)
    values (${q(directPayment)},${q(directBooking)},'captured');
    commit;`);
  const direct = await checked(
    rpc(
      'open_booking_dispute',
      tokens.admin,
      {
        p_booking_id: directBooking,
        p_reason_category: 'service_not_provided',
        p_description: 'Synthetic direct API proof.',
      },
      {
        [traceHeader]: forged,
        'x-quicktrimr-log-proof': '0'.repeat(64),
      },
    ),
    200,
    'A valid authenticated mutation can commit without disclosing a receipt.',
  );
  assert.equal(direct.bookingStatus, 'disputed');

  let parsed;
  for (let attempt = 0; attempt < 10; attempt++) {
    parsed = readFileSync(logFile, 'utf8')
      .split('\n')
      .flatMap((line) => {
        const start = line.indexOf('{"correlationId":');
        if (start < 0) return [];
        try {
          return [JSON.parse(line.slice(start, line.lastIndexOf('}') + 1))];
        } catch {
          return [];
        }
      });
    if (
      parsed.some(
        (line) =>
          line.function === 'open-dispute' && line.bookingId === bookingId,
      )
    )
      break;
    await delay(500);
  }
  const acceptLog = parsed.find(
    (line) =>
      line.function === 'accept-booking-request' &&
      line.bookingId === bookingId,
  );
  assert.ok(
    acceptLog,
    'Accepted booking appears in the real Edge runtime log.',
  );
  assert.equal(acceptLog.userId, users.barberA);
  assert.equal(acceptLog.role, 'barber');
  assert.notEqual(acceptLog.correlationId, forged);
  const captureLog = parsed.find(
    (line) =>
      line.function === 'capture-authorised-payment' &&
      line.correlationId === acceptLog.correlationId,
  );
  assert.ok(captureLog, 'The sweep inherited the accepted request’s trace.');
  assert.equal(captureLog.role, 'service_role');
  assert.match(captureLog.stripeRequestId, /^req_[A-Za-z0-9]+$/);
  assert.equal(captureLog.paymentId, paymentId);
  assert.equal(captureLog.bookingId, bookingId);
  assert.ok(
    captureLog.transitions.some(
      ({ entity, before, after }) =>
        entity === 'payment' &&
        before === 'capture_pending' &&
        after === 'captured',
    ),
  );
  assert.ok(
    captureLog.transitions.some(
      ({ entity, before, after }) =>
        entity === 'booking' &&
        before === 'accepted_pending_payment' &&
        after === 'paid_confirmed',
    ),
  );
  const adminLog = parsed.find(
    (line) => line.function === 'open-dispute' && line.bookingId === bookingId,
  );
  assert.ok(
    adminLog,
    'Authenticated RPC returned an internal committed transition receipt.',
  );
  assert.equal(adminLog.userId, users.admin);
  assert.equal(adminLog.role, 'admin');
  assert.notEqual(adminLog.correlationId, acceptLog.correlationId);
  assert.deepEqual(adminLog.transitions, [
    {
      entity: 'booking',
      before: 'paid_confirmed',
      after: 'disputed',
      count: 1,
    },
  ]);
  const proof = JSON.stringify([acceptLog, captureLog, adminLog]);
  assert.doesNotMatch(
    proof,
    /Synthetic Log St|Synthetic Log Customer|0491570006|synthetic-forged-proof|client_secret|stripe-signature|authorization|sk_test_|rk_test_|:4503\b/,
  );
  assert.equal(proof.includes(intentId), false);
  console.log(
    'PASS live Edge accept → payment sweep → Stripe test capture, one charge and immutable history/audit outcomes.',
  );
  console.log(
    'PASS shared correlation, verified Stripe request ID, exact committed booking/payment transitions, authenticated admin receipt and direct API protection.',
  );
} finally {
  if (intentId) {
    const intent = await provider(() =>
      stripe.paymentIntents.retrieve(intentId),
    );
    assert.equal(intent.livemode, false);
    if (intent.status === 'requires_capture')
      await provider(() =>
        stripe.paymentIntents.cancel(
          intentId,
          {},
          {
            idempotencyKey: 'quicktrimr:logging-qa-release:' + intentId,
          },
        ),
      );
  }
}
