import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { apiJson, makeUsers } from '../db/api-test-helpers.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';
import { localStatus } from '../db/local-api.mjs';
import { queryLocal } from '../db/verify.mjs';

const workdir = process.argv[2];
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_booking_push_test"$/m,
);
const stack = localStatus({ workdir, port: 61321 });
const sql = (command) => queryLocal(command, 'quicktrimr_booking_push_test');
const { tokens, users } = await makeUsers(stack);
const service = stack.SERVICE_ROLE_KEY;
const post = (path, input, token) =>
  apiJson(stack, path, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });
const rpcPath = (name) => '/rest/v1/rpc/' + name;
const rpc = async (name, body, token = service) => {
  const result = await post(rpcPath(name), body, token);
  assert.ok(
    [200, 204].includes(result.status),
    `${name} failed (${result.status}, ${result.body?.code ?? 'unknown'}).`,
  );
  return result.body;
};
const workerPath = '/functions/v1/process-booking-notifications';
const run = (token = service) => post(workerPath, {}, token);
const start = () => rpc('start_booking_push_run', {});
const take = (lease) => rpc('take_booking_push_work', { p_lease: lease });
const finish = (lease, failed = false) =>
  rpc('finish_booking_push_run', { p_lease: lease, p_failed: failed });
const record = (lease, results) =>
  rpc('record_booking_push_results', { p_lease: lease, p_results: results });
const barber = q(users.barberA);
const client = q(users.clientA);
const installation = randomUUID();
const fakeToken = 'ExpoPushToken[' + randomUUID() + ']';

sql(`insert into public.profiles(id, role, verification_status, onboarding_completed_at)
  values (${barber}, 'barber', 'verified', now()), (${client}, 'client', 'not_started', now());
insert into public.client_profiles(id) values (${client});
insert into public.barber_profiles(id, display_name) values (${barber}, 'Synthetic Barber');`);

const serviceProbe = await run();
assert.equal(
  serviceProbe.status,
  200,
  'Worker endpoint starts and completes its pass.',
);
assert.deepEqual(serviceProbe.body, { claimed: 0, submitted: 0, failed: 0 });
for (const token of [tokens.clientA, tokens.barberA]) {
  assert.equal((await run(token)).status, 403);
  assert.equal(
    (await post(rpcPath('start_booking_push_run'), {}, token)).status,
    403,
  );
  assert.equal(
    (await post(rpcPath('get_latest_payout_attention_notice'), {}, token))
      .status,
    403,
  );
  assert.equal(
    (await apiJson(stack, '/rest/v1/booking_push_intents', token)).status,
    404,
  );
}
assert.equal((await run(null)).status, 401);

await rpc(
  'register_my_push_device',
  { p_installation_id: installation, p_expo_push_token: fakeToken },
  tokens.barberA,
);

function request(deadline) {
  const id = randomUUID();
  const payment = randomUUID();
  sql(`begin;
    insert into public.booking_requests(id, client_id, barber_id, booking_type, status, expires_at)
      values (${q(id)}, ${client}, ${barber}, 'available_now', 'pending', clock_timestamp() + ${deadline});
    insert into public.payments(id, booking_request_id, status, gross_cents, commission_cents, barber_net_cents,
      refunded_cents, stripe_payment_intent_id, request_authorised_at, authorisation_expires_at)
      values (${q(payment)}, ${q(id)}, 'authorised', 4500, 900, 3600, 0, ${q('pi_Notify' + payment.replaceAll('-', ''))},
      clock_timestamp(), clock_timestamp() + interval '1 hour');
    commit;`);
  return id;
}

const received = request("interval '5 minutes'");
sql(
  `select private.enqueue_booking_push('request_received', ${q(received)}, ${q(received)}, ${barber}, clock_timestamp());`,
);
assert.equal(
  sql(
    `select count(*) from private.booking_push_intents where source_id = ${q(received)}`,
  ),
  '1',
);
const leases = await Promise.all([start(), start(), start()]);
assert.equal(leases.filter(Boolean).length, 1);
const lease = leases.find(Boolean);
const { messages } = await take(lease);
assert.equal(messages.length, 1);
assert.equal(messages[0].kind, 'request_received');
assert.ok(
  messages[0].token === fakeToken,
  'Only the verified addressed barber receives the payload.',
);
assert.equal((await take(lease)).messages.length, 0);
assert.equal(
  await record(lease, [{ id: messages[0].id, state: 'unknown' }]),
  1,
);
await finish(lease, true);
assert.equal(
  sql(`select status from public.booking_requests where id = ${q(received)}`),
  'pending',
);
assert.equal(
  sql(
    `select state from private.booking_push_deliveries where id = ${q(messages[0].id)}`,
  ),
  'unknown',
);

request("interval '-1 second'");
const beforeCrash = await start();
sql(
  "update private.booking_push_worker set lease_until = clock_timestamp() - interval '1 second'",
);
const recovered = await start();
assert.ok(recovered && recovered !== beforeCrash);
assert.equal(
  (await take(recovered)).messages.length,
  0,
  'Elapsed deadlines suppress incoming requests.',
);
await finish(recovered);

request("interval '5 minutes'");
const interruption = await start();
const abandoned = await take(interruption);
assert.equal(abandoned.messages.length, 1);
sql(`update private.booking_push_worker w set lease_until = clock_timestamp() - interval '1 second';
  update private.booking_push_deliveries set due_at = clock_timestamp() - interval '1 second' where id = ${q(abandoned.messages[0].id)};`);
const afterInterruption = await start();
assert.deepEqual(await take(afterInterruption), {
  ambiguous: 1,
  messages: [],
  receipts: [],
});
await finish(afterInterruption, true);

request("interval '5 minutes'");
const retry = await start();
const first = (await take(retry)).messages[0];
assert.equal(await record(retry, [{ id: first.id, state: 'retry' }]), 0);
await finish(retry);
assert.equal(
  sql(
    `select state from private.booking_push_deliveries where id = ${q(first.id)}`,
  ),
  'pending',
);
await rpc(
  'revoke_my_push_device',
  { p_installation_id: installation },
  tokens.barberA,
);
sql(
  `update private.booking_push_deliveries set due_at = clock_timestamp() where id = ${q(first.id)};`,
);
const afterSignOut = await start();
assert.equal((await take(afterSignOut)).messages.length, 0);
await finish(afterSignOut);
assert.equal(
  sql(
    `select state from private.booking_push_deliveries where id = ${q(first.id)}`,
  ),
  'skipped',
);

const staleRequest = request("interval '5 minutes'");
sql(`update private.booking_push_worker set last_started_at = clock_timestamp() - interval '3 minutes';
  update private.booking_push_intents set occurred_at = clock_timestamp() - interval '2 minutes' where source_id = ${q(staleRequest)};`);
const health = JSON.parse(sql('select private.booking_push_health()'));
assert.equal(health.stale, true);
assert.equal(health.overdue, true);
assert.ok(health.lastFailureAt);
const final = await run();
assert.equal(final.status, 200);
assert.equal(final.body.submitted, 0);
const recoveredHealth = JSON.parse(sql('select private.booking_push_health()'));
assert.equal(recoveredHealth.stale, false);
assert.equal(recoveredHealth.overdue, false);

console.log(
  'Verified real worker/API denial, atomic outbox, deadline suppression, concurrent dispatch, interruption, uncertain result, retry, sign-out and health recovery.',
);

const requestId = request("interval '5 minutes'");
const bookingId = randomUUID();
const completedId = randomUUID();
const disputeId = randomUUID();
const warningId = randomUUID();
const reliabilityId = randomUUID();
sql(`begin;
  update public.booking_requests set status = 'accepted' where id = ${q(requestId)};
  insert into public.bookings (id, request_id, client_id, barber_id, booking_type, status, service_price_cents,
    commission_pct_snapshot, gross_cents, commission_cents, barber_net_cents, client_respond_by)
    values (${q(bookingId)}, ${q(requestId)}, ${client}, ${barber}, 'available_now', 'paid_confirmed',
      4500, 20, 4500, 900, 3600, clock_timestamp() + interval '1 hour');
  update public.payments set booking_id = ${q(bookingId)} where booking_request_id = ${q(requestId)};
  insert into private.payment_capture_events(payment_id, booking_id, outcome)
    select id, ${q(bookingId)}, 'capture_failed' from public.payments where booking_request_id = ${q(requestId)};
  update public.payments set status = 'captured', stripe_charge_id = 'ch_Notify' || replace(id::text, '-', ''),
    stripe_balance_transaction_id = 'txn_Notify' || replace(id::text, '-', ''), processing_fee_cents = 100
    where booking_request_id = ${q(requestId)};
  insert into private.payment_capture_events(payment_id, booking_id, outcome)
    select id, ${q(bookingId)}, 'captured' from public.payments where booking_request_id = ${q(requestId)};
  insert into private.booking_on_the_way_events values (${q(bookingId)}, ${client}, clock_timestamp());
  insert into private.booking_barber_completed_events values (${q(bookingId)}, ${client}, clock_timestamp());
  insert into public.booking_status_history(id, booking_id, to_status, reason)
    values (${q(warningId)}, ${q(bookingId)}, 'completion_prompt_sent', 'RULE-COMPLETE-04'),
      (${q(completedId)}, ${q(bookingId)}, 'completed', 'RULE-COMPLETE-04');
  insert into private.booking_final_prompt_events
    values (${q(bookingId)}, ${client}, ${q(warningId)}, clock_timestamp(), clock_timestamp() + interval '1 hour');
  insert into private.booking_completion_outcome_events
    values (${q(completedId)}, ${q(bookingId)}, ${barber}, 'completed', clock_timestamp());
  insert into public.disputes (id, booking_id, status) values (${q(disputeId)}, ${q(bookingId)}, 'open');
  insert into private.dispute_admin_notice_events values (${q(disputeId)}, clock_timestamp());
  update public.disputes set status = 'resolved_barber_paid', resolved_at = clock_timestamp() where id = ${q(disputeId)};
  update public.barber_earnings set status = 'available', available_at = clock_timestamp() where booking_id = ${q(bookingId)};
  insert into private.payout_notice_events (barber_id, kind, notify_admin)
    values (${barber}, 'paid', false), (${barber}, 'account_action_required', true);
  insert into public.barber_reliability_events(id, barber_id) values (${q(reliabilityId)}, ${barber});
  insert into private.barber_reliability_notices (event_id, barber_id, occurred_at, previous_level, level)
    values (${q(reliabilityId)}, ${barber}, clock_timestamp(), 'good_standing', 'restricted');
  insert into public.booking_status_history(booking_id, to_status, reason)
    values (${q(bookingId)}, 'cancelled', 'synthetic notification fixture');
  commit;`);

for (const status of ['declined', 'expired']) {
  const id = request("interval '5 minutes'");
  sql(
    `update public.booking_requests set status = ${q(status)} where id = ${q(id)};`,
  );
}
const triggeredKinds = JSON.parse(
  sql(`select jsonb_agg(distinct kind) from private.booking_push_intents
  where recipient_id in (${client}, ${barber});`),
);
assert.deepEqual(
  new Set(triggeredKinds),
  new Set([
    'request_received',
    'request_accepted',
    'request_declined',
    'request_expired',
    'request_cancelled',
    'capture_confirmed',
    'capture_failed',
    'on_the_way',
    'completion_prompt',
    'final_warning',
    'service_completed',
    'dispute_opened',
    'dispute_resolved',
    'review_prompt',
    'balance_changed',
    'payout_updated',
    'payout_attention',
    'reliability_updated',
  ]),
);
assert.equal(
  sql(`select count(*) from private.booking_push_intents
  where kind = 'dispute_resolved' and source_id = ${q(disputeId)}`),
  '2',
);
console.log(
  'Verified every push kind from its committed event source, including both dispute-resolution recipients.',
);
