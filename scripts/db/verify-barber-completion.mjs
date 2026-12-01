import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

import { BOOKING_STATUS } from '../../packages/shared/src/index.ts';
import {
  clientBookingDetailSchema,
  barberBookingDetailSchema,
  markJobCompleteByBarberResponseSchema,
} from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody, makeUsers } from './api-test-helpers.mjs';
import { sqlValue as q } from './core-fixtures.mjs';
import { localStatus } from './local-api.mjs';
import { queryLocal } from './verify.mjs';

const project = 'quicktrimr_completion_test';
const workdir = process.argv[2];
assert.ok(workdir, 'Pass the disposable completion test workdir.');
assert.match(
  readFileSync(workdir + '/supabase/config.toml', 'utf8'),
  /^project_id = "quicktrimr_completion_test"$/m,
);
const stack = localStatus({ workdir, port: 59321 });
const sql = (statement) => queryLocal(statement, project);
const { users, tokens } = await makeUsers(stack, {
  additional: ['admin'],
  adversarialMetadata: true,
});
const barber = q(users.barberA);
const client = q(users.clientA);

sql(`begin;
  insert into public.profiles(id,role,verification_status,onboarding_completed_at) values
    (${client},'client','not_started',now()),(${q(users.clientB)},'client','not_started',now()),
    (${barber},'barber','verified',now()),(${q(users.barberB)},'barber','verified',now()),
    (${q(users.admin)},'admin','not_started',now());
  insert into public.client_profiles(id) values(${client}),(${q(users.clientB)});
  insert into public.barber_profiles(id,display_name,service_area) values
    (${barber},'Synthetic Completion Barber','SRID=4326;POINT(151.2 -33.8)'::extensions.geography),
    (${q(users.barberB)},'Other Synthetic Barber',null);
  commit;`);

const activeStatuses = ['paid_confirmed', 'on_the_way', 'arrived'];
function fixture({
  status = 'paid_confirmed',
  requestStatus = 'accepted',
  captured = true,
  proof = true,
  withContact = false,
} = {}) {
  const id = randomUUID();
  const request = randomUUID();
  const payment = randomUUID();
  const address = randomUUID();
  const suffix = payment.replaceAll('-', '');
  sql(`begin;
    insert into public.booking_requests(id,client_id,barber_id,booking_type,status,scheduled_for,expires_at)
      values(${q(request)},${client},${barber},'scheduled',${q(requestStatus)},
        ${withContact ? 'now()' : "now()+interval '1 hour'"},now()+interval '1 hour');
    ${
      withContact
        ? `
    insert into public.client_addresses(id,client_id,location)
      values(${q(address)},${client},'SRID=4326;POINT(151.2 -33.8)'::extensions.geography);
    insert into private.booking_request_snapshots(request_id,service_price_cents,commission_pct_snapshot,
      gross_cents,commission_cents,barber_net_cents,cancellation_refund_pct,cancellation_inconvenience_pct,
      late_cancel_window_hours,client_address_id,address_snapshot,address_location,client_snapshot,
      barber_snapshot,service_snapshot,created_at)
      select ${q(request)},4503,20,4503,900,3603,75,25,12,id,
        '{"line1":"10 Example Street","unit":"2","suburb":"Sydney","state":"NSW","postcode":"2000","accessNotes":"Synthetic side entry"}',
        location,'{"displayName":"Synthetic Client","mobile":"+61400000000"}','{}','{"displayName":"Haircut"}',now()
      from public.client_addresses where id=${q(address)};
    `
        : ''
    }
    insert into public.bookings(id,request_id,client_id,barber_id,booking_type,status,service_price_cents,
      commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents)
      values(${q(id)},${q(request)},${client},${barber},'scheduled',${q(status)},4503,20,4503,900,3603);
    insert into public.payments(id,booking_request_id,booking_id,status,gross_cents,commission_cents,barber_net_cents,
      refunded_cents,stripe_payment_intent_id,authorisation_expires_at,stripe_charge_id,
      stripe_balance_transaction_id,processing_fee_cents)
      values(${q(payment)},${q(request)},${q(id)},'${captured ? 'captured' : 'authorised'}',4503,900,3603,0,
        ${q('pi_Completion' + suffix)},now()+interval '1 day',
        ${captured ? `${q('ch_Completion' + suffix)},${q('txn_Completion' + suffix)},100` : 'null,null,null'});
    ${
      captured && proof
        ? `insert into private.payment_capture_events(payment_id,booking_id,outcome)
      values(${q(payment)},${q(id)},'captured');`
        : ''
    }
    commit;`);
  return { id, payment };
}

function post(path, input, token) {
  return apiJson(stack, path, token, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
const edge = (input, token = tokens.barberA) =>
  post('/functions/v1/mark-job-complete-by-barber', input, token);
const complete = ({ id }, token = tokens.barberA) =>
  edge({ bookingId: id }, token);
const rpc = (name, input, token) => post('/rest/v1/rpc/' + name, input, token);
const detailArgs = (book) => ({
  p_booking_id: book.id,
  p_include_client: true,
  p_include_travel_actions: true,
});
const detail = (book, token = tokens.barberA) =>
  rpc(
    'get_barber_booking',
    {
      ...detailArgs(book),
      p_include_completion: true,
    },
    token,
  );
const conflict = { status: 409, body: { error: 'invalid_status_transition' } };
const missing = { status: 404, body: { error: 'booking_not_found' } };

function effects({ id }) {
  return JSON.parse(
    sql(`select jsonb_build_object(
    'status', b.status, 'deadline', b.client_respond_by,
    'earning', (select jsonb_build_object('id', id,'status',status,'availableAt',available_at,
      'grossCents',gross_cents,'commissionCents',commission_cents,'barberNetCents',barber_net_cents)
      from public.barber_earnings where booking_id=b.id),
    'history', (select coalesce(jsonb_agg(jsonb_build_array(from_status, to_status, actor_id,
      actor_role, reason, created_at)), '[]') from public.booking_status_history where booking_id=b.id),
    'audit', (select coalesce(jsonb_agg(jsonb_build_array(actor_id, actor_role, reason,
      previous_value, new_value, created_at)), '[]') from public.audit_logs
      where entity_id=b.id and action='booking.completed_by_barber'),
    'intent', (select coalesce(jsonb_agg(to_jsonb(e)),'[]')
      from private.booking_barber_completed_events e where e.booking_id=b.id)
  ) from public.bookings b where b.id=${q(id)};`),
  );
}

const probe = fixture();
assert.equal((await complete(probe, null)).status, 401);
assert.equal((await detail(probe, null)).status, 401);
for (const role of ['clientA', 'admin']) {
  assertRawBody(
    await complete(probe, tokens[role]),
    { status: 403, body: { error: 'forbidden' } },
    'Non-barber denial',
  );
  const response = await detail(probe, tokens[role]);
  assert.equal(response.status, 403);
  assert.equal(response.body.message, 'booking_view_forbidden');
}
assertRawBody(
  await complete(probe, tokens.barberB),
  missing,
  'Foreign booking',
);
const foreignDetail = await detail(probe, tokens.barberB);
assert.equal(foreignDetail.status, 404);
assert.equal(foreignDetail.body.message, 'booking_not_found');
assert.deepEqual(Object.keys(foreignDetail.body).sort(), [
  'code',
  'details',
  'hint',
  'message',
]);
assertRawBody(await complete({ id: randomUUID() }), missing, 'Unknown booking');
const invalid = await edge({ bookingId: 'wrong' });
assert.equal(invalid.status, 422);
assert.ok(invalid.body.fields.bookingId);
const extra = await edge({ bookingId: probe.id, extra: true });
assert.equal(extra.status, 422);
assert.ok(extra.body.fields._request);
assert.equal(effects(probe).status, 'paid_confirmed');
for (const status of BOOKING_STATUS.filter(
  (value) => !activeStatuses.includes(value),
)) {
  const book = fixture({ status });
  const before = effects(book);
  const response = await detail(book);
  assert.equal(response.status, 200);
  assert.equal('clientRespondBy' in response.body, false);
  assert.equal(
    barberBookingDetailSchema
      .parse(response.body)
      .actions.includes('mark_job_complete'),
    false,
  );
  assertRawBody(await complete(book), conflict, status);
  assertRawBody(effects(book), before, 'Unchanged after rejection');
}
const unmatchedCapture = [
  fixture({ proof: false }),
  fixture({ captured: false }),
  fixture({ requestStatus: 'cancelled' }),
];
for (const book of unmatchedCapture) {
  assertRawBody(
    await complete(book),
    conflict,
    'Unverified capture or request',
  );
}
const disputed = fixture();
sql(
  `insert into public.disputes(booking_id,status) values(${q(disputed.id)},'open');`,
);
assertRawBody(await complete(disputed), conflict, 'Open dispute');
const underReview = fixture();
sql(`insert into private.stripe_payment_reviews (payment_id,source,object_id,observed_cents,provider_status)
  values(${q(underReview.payment)},'unmatched_refund',${q('re_Completion' + randomUUID().replaceAll('-', ''))},100,'succeeded');`);
assertRawBody(await complete(underReview), conflict, 'Payment review hold');
const partiallyRefunded = fixture();
sql(`update public.payments set status='partially_refunded', refunded_cents=100
  where id=${q(partiallyRefunded.payment)};`);
assertRawBody(await complete(partiallyRefunded), conflict, 'Partial refund');
const missingEarning = fixture();
sql(
  `delete from public.barber_earnings where booking_id=${q(missingEarning.id)};`,
);
assertRawBody(
  await complete(missingEarning),
  conflict,
  'Missing verified pending earning',
);
for (const book of [
  ...unmatchedCapture,
  disputed,
  underReview,
  partiallyRefunded,
  missingEarning,
]) {
  const response = await detail(book);
  assert.equal(response.status, 200);
  assert.equal(
    barberBookingDetailSchema
      .parse(response.body)
      .actions.includes('mark_job_complete'),
    false,
  );
}
console.log(
  'PASS authorization, field-level errors, every ineligible status and financial prerequisites',
);

const readMinimum = () =>
  Number(
    sql(
      "select value #>> '{}' from private.platform_config where key='completion_response_min';",
    ),
  );
const updateMinimum = (minutes) =>
  sql(
    `update private.platform_config set value=to_jsonb(${minutes}::integer) where key='completion_response_min';`,
  );
const original = readMinimum();
assert.equal(original, 60, 'Default matches CFG-COMPLETION-RESPONSE-MIN');
try {
  for (const [index, status] of activeStatuses.entries()) {
    const withContact = status === 'arrived';
    const book = fixture({ status, withContact });
    const beforeDetail = await detail(book);
    assert.equal(beforeDetail.status, 200);
    const eligible = barberBookingDetailSchema.parse(beforeDetail.body);
    assert.equal(eligible.status, status);
    assert.equal(eligible.actions.includes('mark_job_complete'), true);
    assert.equal('clientRespondBy' in beforeDetail.body, false);
    if (withContact) {
      assert.equal(eligible.client?.address.line1, '10 Example Street');
      assert.equal(eligible.client?.phone, '+61400000000');
      const hidden = await rpc(
        'get_barber_booking',
        {
          ...detailArgs(book),
          p_include_completion: true,
          p_include_client: false,
        },
        tokens.barberA,
      );
      const { client: _contact, ...redacted } = beforeDetail.body;
      assertRawBody(hidden, { status: 200, body: redacted }, 'Contact opt-out');
    }
    const { actions, ...previousFields } = beforeDetail.body;
    assertRawBody(
      await rpc('get_barber_booking', detailArgs(book), tokens.barberA),
      {
        status: 200,
        body: {
          ...previousFields,
          actions: actions.filter((action) => action !== 'mark_job_complete'),
        },
      },
      'Travel-enabled callers receive the previous contract',
    );
    const earlier = await rpc(
      'get_barber_booking',
      {
        p_booking_id: book.id,
        p_include_client: true,
      },
      tokens.barberA,
    );
    assert.equal(earlier.status, 200);
    assert.deepEqual(earlier.body, {
      ...previousFields,
      actions: actions.filter((action) => action === 'cancel_booking'),
    });
    const prior = effects(book);
    const minutes = original + index + 1;
    updateMinimum(minutes);
    const beforeTime = sql('select to_jsonb(clock_timestamp());');
    const attempts = await Promise.all(
      Array.from({ length: 6 }, () =>
        edge({
          bookingId: book.id,
          userId: users.barberB,
          status: 'completed',
          clientRespondBy: '2000-01-01T00:00:00Z',
          earningStatus: 'available',
        }),
      ),
    );
    assert.equal(attempts[0].status, 200, 'Eligible response status');
    const receipt = markJobCompleteByBarberResponseSchema.parse(
      attempts[0].body,
    );
    for (const attempt of attempts)
      assertRawBody(
        attempt,
        attempts[0],
        'Concurrent repeat returns same receipt',
      );
    assertRawBody(
      receipt,
      {
        bookingId: book.id,
        status: 'completed_by_barber',
        clientRespondBy: receipt.clientRespondBy,
        earningStatus: 'pending',
      },
      'Completion receipt',
    );

    const after = effects(book);
    assertRawBody(after.earning, prior.earning, 'Unchanged held earning');
    assert.equal(after.status, 'completed_by_barber');
    assert.equal(after.deadline, receipt.clientRespondBy);
    const recorded = after.history[0]?.[5];
    assert.equal(
      sql(`select (
        b.client_respond_by - h.created_at = make_interval(mins => ${minutes})
        and h.created_at between ${q(JSON.parse(beforeTime))}::timestamptz and clock_timestamp()
      ) from public.bookings b join public.booking_status_history h on h.booking_id=b.id
      where b.id=${q(book.id)};`),
      't',
    );
    assertRawBody(
      after.history,
      [
        [
          status,
          'completed_by_barber',
          users.barberA,
          'barber',
          'RULE-COMPLETE-02',
          recorded,
        ],
      ],
      'One status entry',
    );
    assertRawBody(
      after.audit,
      [
        [
          users.barberA,
          'barber',
          'RULE-COMPLETE-02',
          { status },
          {
            status: 'completed_by_barber',
            clientRespondBy: receipt.clientRespondBy,
          },
          recorded,
        ],
      ],
      'One audit entry',
    );
    assertRawBody(
      after.intent,
      [{ booking_id: book.id, client_id: users.clientA, created_at: recorded }],
      'One minimal durable notification event',
    );

    updateMinimum(minutes + 1);
    assertRawBody(
      await complete(book),
      attempts[0],
      'Later repeat preserves original time',
    );
    assertRawBody(effects(book), after, 'No duplicate effects');
    const release = await rpc(
      'release_barber_earning',
      { p_earning_id: after.earning.id },
      stack.SERVICE_ROLE_KEY,
    );
    assert.equal(
      release.status,
      409,
      'Marking complete must not release funds',
    );
    const clientDetail = await rpc(
      'get_client_booking',
      { p_booking_id: book.id },
      tokens.clientA,
    );
    assert.equal(
      clientBookingDetailSchema.parse(clientDetail.body).status,
      'completed_by_barber',
    );
    const barberDetail = await rpc(
      'get_barber_booking',
      detailArgs(book),
      tokens.barberA,
    );
    assert.equal(
      barberBookingDetailSchema.parse(barberDetail.body).status,
      'completed_by_barber',
    );
    assert.equal('client' in barberDetail.body, false);
    assert.equal('clientRespondBy' in barberDetail.body, false);
    const reopened = await detail(book);
    assertRawBody(
      reopened,
      {
        status: 200,
        body: {
          ...barberDetail.body,
          clientRespondBy: receipt.clientRespondBy,
        },
      },
      'Owned detail shows the persisted deadline and omits contact and completion action',
    );
  }
} finally {
  updateMinimum(original);
}
console.log(
  'PASS 18 parallel calls across three valid states, server-clock configuration, one history/audit/notification and unchanged earnings',
);
console.log(
  'PASS owned completion projection, legacy payloads, financial eligibility and persisted deadline',
);

const eta = fixture({ status: 'on_the_way' });
const etaStep = (step) =>
  rpc(
    'booking_eta_step',
    {
      p_booking_id: eta.id,
      p_barber_id: users.barberA,
      p_step: step,
    },
    stack.SERVICE_ROLE_KEY,
  );
const sharing = await etaStep('start');
assert.equal(sharing.status, 200);
assert.ok(sharing.body.samplePermit, 'ETA was active before completion');
const requireMobile = createRequire(
  new URL('../../apps/mobile/package.json', import.meta.url),
);
const { createClient } = requireMobile('@supabase/supabase-js');
const listener = createClient(stack.API_URL, stack.ANON_KEY, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  },
});
await listener.realtime.setAuth(tokens.clientA);
const channel = listener.channel('client-booking-status:' + eta.id, {
  config: { private: true },
});
let deliver;
const received = new Promise((resolve) => {
  deliver = resolve;
});
channel.on('broadcast', { event: 'booking-changed' }, deliver);
async function withDeadline(result, message) {
  let timer;
  try {
    return await Promise.race([
      result,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), 10_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
try {
  const subscribed = new Promise((resolve) => channel.subscribe(resolve));
  assert.equal(
    await withDeadline(subscribed, 'Private subscription timed out'),
    'SUBSCRIBED',
  );
  // Local Realtime starts its replication slot on the first subscriber.
  const readyBy = Date.now() + 10_000;
  const broadcasting = () =>
    sql(`select exists (
    select from pg_replication_slots
    where slot_name like 'supabase_realtime_messages_replication_slot_%' and active
  );`) === 't';
  while (!broadcasting() && Date.now() < readyBy) await delay(80);
  assert.ok(broadcasting(), 'Local broadcast replication did not start');
  assert.equal((await complete(eta)).status, 200);
  const event = await withDeadline(
    received,
    'No completion status notification',
  );
  assertRawBody(
    Object.keys(event.payload),
    ['id'],
    'Only the status signal transport ID',
  );
  const data = await rpc(
    'get_client_booking',
    { p_booking_id: eta.id },
    tokens.clientA,
  );
  assert.equal(
    clientBookingDetailSchema.parse(data.body).status,
    'completed_by_barber',
  );
} finally {
  await listener.removeChannel(channel);
  listener.realtime.disconnect();
}
assert.equal((await etaStep('prepare')).status, 409);
assert.equal(
  sql(`select (not sharing and permit is null and active_attempt is null and next_signal_at is null)
  from private.booking_eta_control where booking_id=${q(eta.id)};`),
  't',
);
assert.equal(
  sql(`select count(*) from realtime.messages
  where topic='client-booking-eta:' || ${q(eta.id)} and event='eta-unavailable';`),
  '1',
);
const scheduled = effects(eta);
assert.equal(
  sql(`select count(*) from public.bookings
  where status='completed_by_barber' and client_respond_by is not null
    and client_respond_by <= ${q(scheduled.deadline)}::timestamptz and id=${q(eta.id)};`),
  '1',
);
assert.equal(
  sql(`select count(*) from public.bookings
  where status='completed_by_barber' and client_respond_by is not null
    and client_respond_by < ${q(scheduled.deadline)}::timestamptz and id=${q(eta.id)};`),
  '0',
);
const dueIndex = sql(`select pg_get_indexdef(indexrelid) from pg_index
  where indexrelid='public.booking_barber_completion_due_idx'::regclass and indisvalid and indisready;`);
assert.match(
  dueIndex,
  /\(client_respond_by, id\) WHERE .*completed_by_barber.*client_respond_by IS NOT NULL/,
);
console.log(
  'PASS ETA revocation, private client status delivery and indexed deadline at equality',
);

const rollback = fixture();
sql(`insert into private.booking_barber_completed_events (booking_id,client_id,created_at)
  values(${q(rollback.id)},${client},now());`);
const beforeRollback = effects(rollback);
assertRawBody(
  await complete(rollback),
  { status: 500, body: { error: 'internal_error' } },
  'Failed event write',
);
assertRawBody(
  effects(rollback),
  beforeRollback,
  'Failed event write rolls back state and audits',
);
assert.equal(
  sql(
    "select relrowsecurity from pg_class where oid='private.booking_barber_completed_events'::regclass;",
  ),
  't',
);
for (const token of [
  tokens.clientA,
  tokens.clientB,
  tokens.barberA,
  tokens.barberB,
  tokens.admin,
  null,
]) {
  const inaccessible = await apiJson(
    stack,
    '/rest/v1/booking_barber_completed_events',
    token,
  );
  assert.ok(inaccessible.status >= 400);
  for (const method of ['POST', 'PATCH', 'DELETE']) {
    const denied = await apiJson(
      stack,
      '/rest/v1/booking_barber_completed_events?booking_id=eq.' + probe.id,
      token,
      {
        method,
        headers: { 'content-profile': 'private' },
        ...(method === 'DELETE'
          ? {}
          : { body: JSON.stringify({ booking_id: probe.id }) }),
      },
    );
    assert.ok(denied.status >= 400);
  }
}
for (const token of [tokens.clientA, tokens.clientB, tokens.barberA]) {
  const directRead = await apiJson(
    stack,
    '/rest/v1/bookings?id=eq.' + eta.id + '&select=client_respond_by',
    token,
  );
  assert.equal(directRead.status, 403, 'Direct deadline column read is denied');
  assert.equal(directRead.body.code, '42501');
}
const update = await apiJson(
  stack,
  '/rest/v1/bookings?id=eq.' + eta.id,
  tokens.barberA,
  {
    method: 'PATCH',
    body: JSON.stringify({ client_respond_by: '2000-01-01T00:00:00Z' }),
  },
);
assert.ok(
  update.status >= 400 ||
    (Array.isArray(update.body) && update.body.length === 0),
);
assert.equal(effects(eta).deadline, scheduled.deadline);
console.log(
  'PASS rollback on intent failure, private event RLS and server-owned deadline',
);

const travel = fixture();
for (const [path, status] of [
  ['mark-on-the-way', 'on_the_way'],
  ['mark-arrived', 'arrived'],
]) {
  const result = await post(
    '/functions/v1/' + path,
    { bookingId: travel.id },
    tokens.barberA,
  );
  assert.equal(result.status, 200);
  assert.equal(result.body.status, status);
}
console.log(
  'PASS departure and arrival still work through the shared Edge handler',
);
