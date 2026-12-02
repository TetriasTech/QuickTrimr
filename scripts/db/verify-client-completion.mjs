import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import { BOOKING_STATUS } from '../../packages/shared/src/index.ts';
import {
  clientBookingDetailSchema,
  confirmJobCompleteByClientResponseSchema,
  openDisputeResponseSchema,
} from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody } from './api-test-helpers.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const { project, stack, sql, users, tokens, fixture, post, rpc } =
  await completionFixtures(process.argv[2]);
const earlyStatuses = ['paid_confirmed', 'on_the_way', 'arrived'];
const responseStages = ['completed_by_barber', 'completion_prompt_sent'];
const client = tokens.clientA;
const confirm = (book, token = client, extra = {}) =>
  post(
    '/functions/v1/confirm-job-complete-by-client',
    { bookingId: book.id, ...extra },
    token,
  );
const details = {
  reasonCategory: 'service_not_provided',
  description: 'Synthetic test issue.',
};
const dispute = (book, token = client, extra = {}) =>
  post(
    '/functions/v1/open-dispute',
    { bookingId: book.id, ...details, ...extra },
    token,
  );
const fault = (status, error) => ({ status, body: { error } });
const assertFault = (result, status, error) =>
  assertRawBody(result, fault(status, error), error);

function effects(book) {
  return JSON.parse(
    sql(`
    select jsonb_build_object(
      'status', b.status, 'deadline', b.client_respond_by,
      'earning', to_jsonb(e),
      'history', (select coalesce(jsonb_agg(to_jsonb(h)), '[]')
        from public.booking_status_history h where h.booking_id=b.id),
      'releaseAudit', (select count(*) from public.audit_logs
        where entity_id=e.id and action='earning.released'),
      'bookingAudit', (select coalesce(jsonb_agg(to_jsonb(a)), '[]')
        from public.audit_logs a where entity_id=b.id and action in ('booking.completed','booking.disputed')),
      'events', (select coalesce(jsonb_agg(to_jsonb(o)), '[]')
        from private.booking_completion_outcome_events o where o.booking_id=b.id),
      'disputes', (select coalesce(jsonb_agg(to_jsonb(d)), '[]')
        from public.disputes d where d.booking_id=b.id)
    )
    from public.bookings b left join public.barber_earnings e on e.booking_id=b.id
    where b.id=${q(book.id)};`),
  );
}

function checkTransition(book, previous, state, from, next, actor, reason) {
  assert.equal(state.status, next);
  assert.equal(state.deadline, previous.deadline);
  assert.equal(state.history.length, previous.history.length + 1);
  const entry = state.history.find((row) => row.to_status === next);
  assert.ok(entry);
  assert.deepEqual(
    [entry.actor_id, entry.actor_role, entry.from_status, entry.reason],
    [actor, actor ? 'client' : null, from, reason],
  );
  assert.equal(state.bookingAudit.length, 1);
  assertRawBody(
    state.bookingAudit[0].previous_value,
    { status: from },
    'Booking audit before',
  );
  assertRawBody(
    state.bookingAudit[0].new_value,
    { status: next },
    'Booking audit after',
  );
  assert.equal(state.bookingAudit[0].actor_id, actor);
  assertRawBody(
    state.events,
    [
      {
        status_history_id: entry.id,
        booking_id: book.id,
        barber_id: users.barberA,
        status: next,
        created_at: entry.created_at,
      },
    ],
    'One durable, minimal barber notification intent',
  );
}

function checkRelease(previous, state) {
  assert.equal(state.releaseAudit, 1);
  assert.equal(state.earning.status, 'available');
  assert.ok(state.earning.available_at);
  const {
    status: _status,
    available_at: _availableAt,
    updated_at: _updatedAt,
    ...preserved
  } = state.earning;
  const {
    status: _priorStatus,
    available_at: _priorAvailableAt,
    updated_at: _priorUpdatedAt,
    ...before
  } = previous.earning;
  assertRawBody(
    preserved,
    before,
    'Release preserves the existing earning and snapshot amounts',
  );
}

const probe = fixture();
for (const call of [confirm, dispute]) {
  assert.equal((await call(probe, null)).status, 401);
  assert.equal((await call(probe, 'invalid.jwt.value')).status, 401);
  for (const denied of [tokens.barberA, tokens.admin])
    assertFault(await call(probe, denied), 403, 'forbidden');
}
assertFault(await confirm(probe, tokens.clientB), 404, 'booking_not_found');
assertFault(await confirm({ id: randomUUID() }), 404, 'booking_not_found');
assertFault(await dispute(probe, tokens.clientB), 403, 'forbidden');
const foreignStage = fixture({
  status: 'completed_by_barber',
  deadlineSeconds: 60,
});
assertFault(await dispute(foreignStage, tokens.clientB), 403, 'forbidden');
assertFault(
  await confirm(foreignStage, tokens.clientB),
  404,
  'booking_not_found',
);
assert.equal(
  (
    await rpc(
      'confirm_booking_complete_by_client',
      { p_booking_id: probe.id },
      tokens.barberA,
    )
  ).status,
  403,
);
assert.equal(
  (
    await rpc(
      'confirm_booking_complete_by_client',
      { p_booking_id: probe.id },
      tokens.clientB,
    )
  ).status,
  404,
);
const hostileDisputeRpc = (token, input = {}) =>
  rpc(
    'open_booking_dispute',
    {
      p_booking_id: foreignStage.id,
      p_reason_category: details.reasonCategory,
      p_description: details.description,
      ...input,
    },
    token,
  );
assert.equal((await hostileDisputeRpc(tokens.clientB)).status, 403);
assert.equal(
  (await hostileDisputeRpc(client, { p_description: '  \t\n' })).status,
  422,
);
const workerArguments = {
  p_booking_id: foreignStage.id,
  p_expected_status: 'completed_by_barber',
  p_deadline: effects(foreignStage).deadline,
};
assert.equal(
  (await rpc('complete_due_booking', workerArguments, client)).status,
  404,
);
assert.equal(
  sql(`select bool_and(not has_function_privilege(role, 'private.complete_due_booking(uuid,public.booking_status,timestamptz)', 'execute'))
    from unnest(array['anon','authenticated','service_role']) as role;`),
  't',
);
const directInsert = await post(
  '/rest/v1/disputes',
  {
    booking_id: foreignStage.id,
    status: 'open',
    reason_category: details.reasonCategory,
    description: details.description,
  },
  client,
);
assert.equal(directInsert.status, 403);
const malformedConfirm = await confirm({ id: 'wrong' });
assert.equal(malformedConfirm.status, 422);
assert.ok(malformedConfirm.body.fields.bookingId);
const malformedDispute = await dispute(probe, client, {
  reasonCategory: ' ',
  description: 42,
});
assert.equal(malformedDispute.status, 422);
assert.deepEqual(Object.keys(malformedDispute.body.fields).sort(), [
  'description',
  'reasonCategory',
]);
const strayField = await dispute(probe, client, { unexpected: true });
assert.equal(strayField.status, 422);
assert.ok(strayField.body.fields._request);
console.log(
  'PASS authentication, stored roles, owner-only mutations, RPC denial and field errors',
);

for (const status of BOOKING_STATUS.filter(
  (value) =>
    ![...earlyStatuses, ...responseStages, 'completed'].includes(value),
)) {
  const book = fixture({ status });
  const before = effects(book);
  assertFault(await confirm(book), 409, 'invalid_status_transition');
  assertFault(await dispute(book), 409, 'dispute_window_closed');
  assertRawBody(effects(book), before, 'Invalid status has no write effects');
}
const unrelatedComplete = fixture({ status: 'completed' });
assertFault(await confirm(unrelatedComplete), 409, 'already_completed');
assertFault(await dispute(probe), 409, 'dispute_window_closed');

const review = fixture();
sql(`insert into private.stripe_payment_reviews(payment_id,source,object_id,observed_cents,provider_status)
  values(${q(review.payment)},'unmatched_refund',${q('re_' + randomUUID().replaceAll('-', ''))},100,'succeeded');`);
const mismatched = fixture();
sql(
  `update public.barber_earnings set barber_net_cents=barber_net_cents-1 where booking_id=${q(mismatched.id)};`,
);
const disputed = fixture({
  status: 'completed_by_barber',
  deadlineSeconds: 90,
});
sql(
  `insert into public.disputes(booking_id,status) values(${q(disputed.id)},'under_review');`,
);
for (const [book, error] of [
  [fixture({ proof: false }), 'invalid_status_transition'],
  [fixture({ captured: false }), 'invalid_status_transition'],
  [mismatched, 'invalid_status_transition'],
  [review, 'invalid_status_transition'],
  [disputed, 'dispute_open'],
]) {
  const before = effects(book);
  assertFault(await confirm(book), 409, error);
  assertRawBody(
    effects(book),
    before,
    'Failed release rolls back state, audits and notification intent',
  );
}
console.log(
  'PASS illegal transitions, capture proof, amount reconciliation, review holds and rollback',
);

for (const from of [...earlyStatuses, ...responseStages]) {
  const book = fixture({
    status: from,
    deadlineSeconds: responseStages.includes(from) ? 90 : null,
  });
  const before = effects(book);
  const expected = {
    bookingId: book.id,
    status: 'completed',
    earningStatus: 'available',
  };
  if (earlyStatuses.includes(from)) expected.completedBy = 'client';
  const attempts = await Promise.all(
    Array.from({ length: 5 }, () =>
      confirm(book, client, {
        userId: users.clientB,
        status: 'disputed',
        grossCents: 1,
        earningStatus: 'reversed',
        clientRespondBy: '2000-01-01T00:00:00Z',
      }),
    ),
  );
  for (const attempt of attempts) {
    assertRawBody(
      attempt,
      { status: 200, body: expected },
      'Original receipt under concurrent confirmation',
    );
    confirmJobCompleteByClientResponseSchema.parse(attempt.body);
  }
  const state = effects(book);
  checkTransition(
    book,
    before,
    state,
    from,
    'completed',
    users.clientA,
    earlyStatuses.includes(from) ? 'RULE-COMPLETE-03' : 'RULE-COMPLETE-06',
  );
  checkRelease(before, state);
  const detail = await rpc(
    'get_client_booking',
    { p_booking_id: book.id },
    client,
  );
  assert.equal(
    clientBookingDetailSchema.parse(detail.body).status,
    'completed',
  );
  const stale = await post(
    '/functions/v1/mark-job-complete-by-barber',
    { bookingId: book.id },
    tokens.barberA,
  );
  assertFault(stale, 409, 'invalid_status_transition');
  assertRawBody(
    effects(book),
    state,
    'Existing barber action cannot reopen the booking',
  );
}
console.log(
  'PASS 25 parallel confirms, all five valid stages, client-first receipts and one release per booking',
);

const dueCall = (book, stage, deadline) =>
  `select private.complete_due_booking(${q(book.id)}, ${q(stage)}, ${q(deadline)});`;

for (const from of responseStages) {
  const book = fixture({ status: from, deadlineSeconds: 90 });
  const before = effects(book);
  assert.equal(
    sql(dueCall(book, from, before.deadline)),
    'f',
    'A wake-up before the deadline changes nothing',
  );
  const attempts = await Promise.all(
    Array.from({ length: 5 }, () =>
      dispute(book, client, {
        status: 'completed',
        userId: users.clientB,
        reasonCategory: '  service_not_provided  ',
      }),
    ),
  );
  const success = attempts.filter((attempt) => attempt.status === 200);
  assert.equal(success.length, 1);
  for (const repeat of attempts.filter((attempt) => attempt.status !== 200))
    assertFault(repeat, 409, 'dispute_already_open');
  const receipt = openDisputeResponseSchema.parse(success[0].body);
  const state = effects(book);
  checkTransition(
    book,
    before,
    state,
    from,
    'disputed',
    users.clientA,
    'RULE-DISPUTE-02',
  );
  assertRawBody(
    state.earning,
    before.earning,
    'Opening a dispute preserves the pending earning exactly',
  );
  assert.equal(state.releaseAudit, 0);
  assert.equal(state.disputes.length, 1);
  const saved = state.disputes[0];
  assert.deepEqual(
    [saved.id, saved.status, saved.reason_category, saved.description],
    [receipt.disputeId, 'open', details.reasonCategory, details.description],
  );
  const release = await rpc(
    'release_barber_earning',
    { p_earning_id: state.earning.id },
    stack.SERVICE_ROLE_KEY,
  );
  assert.equal(release.status, 409);
  assert.equal(release.body.message, 'dispute_open');
  assert.equal(
    sql(`select count(*) from public.audit_logs where entity_id=${q(receipt.disputeId)}
    and action='dispute.opened' and actor_id=${q(users.clientA)}
    and new_value=jsonb_build_object('bookingId',${q(book.id)}::uuid,'status','open');`),
    '1',
  );

  const visible = await apiJson(
    stack,
    '/rest/v1/disputes?select=id,status&id=eq.' + receipt.disputeId,
    client,
  );
  assertRawBody(
    visible,
    { status: 200, body: [{ id: receipt.disputeId, status: 'open' }] },
    'Owned dispute projection',
  );
  for (const role of [tokens.clientB, tokens.barberA]) {
    const hidden = await apiJson(
      stack,
      '/rest/v1/disputes?select=id,status&id=eq.' + receipt.disputeId,
      role,
    );
    assertRawBody(
      hidden,
      { status: 200, body: [] },
      'Foreign dispute projection',
    );
  }
  for (const role of [client, tokens.clientB, tokens.barberA, tokens.admin]) {
    const privateText = await apiJson(
      stack,
      '/rest/v1/disputes?select=reason_category,description&id=eq.' +
        receipt.disputeId,
      role,
    );
    assert.equal(
      privateText.status,
      403,
      'The existing projection does not expose the newly stored text fields',
    );
  }

  assert.equal(
    sql(`select count(*) from public.bookings where id=${q(book.id)}
    and status in ('completed_by_barber','completion_prompt_sent');`),
    '0',
  );
  assert.equal(
    sql(`do $guard$
    begin
      insert into public.disputes(booking_id,status) values(${q(book.id)},'under_review');
      raise exception 'Expected the unique active dispute constraint';
    exception when unique_violation then null;
    end $guard$;`),
    'DO',
  );
  assertRawBody(
    effects(book),
    state,
    'Direct duplicate insert is rejected by the database',
  );
}
console.log(
  'PASS both dispute windows, unique active disputes, pending hold, raw response privacy and audit',
);

const deadline = '2030-01-01T00:00:00.000001Z';
assert.equal(
  sql(`select
  private.booking_response_window_open(${q(deadline)}, ${q(deadline)}::timestamptz - interval '1 microsecond'),
  private.booking_response_window_open(${q(deadline)}, ${q(deadline)}),
  private.booking_response_window_open(${q(deadline)}, ${q(deadline)}::timestamptz + interval '1 microsecond'),
  private.booking_response_window_open(null, ${q(deadline)});`),
  't|f|f|f',
);
for (const stage of responseStages) {
  const late = fixture({ status: stage, deadlineSeconds: -1 });
  const before = effects(late);
  assertFault(await confirm(late), 409, 'response_window_closed');
  assertFault(await dispute(late), 409, 'dispute_window_closed');
  assertRawBody(effects(late), before, 'Late replies do not consume due work');
  assert.equal(
    sql(dueCall(late, stage, '2030-01-01T00:00:00Z')),
    'f',
    'Stale deadline does not match',
  );
}
console.log(
  'PASS server cutoff at equality, immediately before and after, and closed window error contracts',
);

const psqlArgs = [
  `supabase_db_${project}`,
  'psql',
  '-XqAt',
  '-U',
  'postgres',
  '-d',
  'postgres',
  '-v',
  'ON_ERROR_STOP=1',
];
const exec = promisify(execFile);

async function race(book, stage, expiryWins, response = confirm) {
  const before = effects(book);
  const lock = spawn('docker', ['exec', '-i', ...psqlArgs], {
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const exited = once(lock, 'exit');
  const rows = createInterface({ input: lock.stdout });
  try {
    lock.stdin.write(`begin;
      select 1 from public.booking_requests where id=${q(book.request)} for update;\n`);
    assert.equal((await rows[Symbol.asyncIterator]().next()).value, '1');

    const contenders = Promise.allSettled([
      response(book),
      exec(
        'docker',
        ['exec', ...psqlArgs, '-c', dueCall(book, stage, before.deadline)],
        { timeout: 12000 },
      ),
    ]);
    const isWaiting = () =>
      Number(
        sql(`select count(*) from pg_stat_activity
      where wait_event_type='Lock' and pid <> pg_backend_pid()
        and query_start < ${q(before.deadline)}::timestamptz
        and (query like '%confirm_booking_complete_by_client%'
          or query like '%open_booking_dispute%' or query like '%private.complete_due_booking%');`),
      );
    let waiting = isWaiting();
    for (let attempt = 0; waiting < 2 && attempt < 30; attempt++) {
      await delay(40);
      waiting = isWaiting();
    }
    assert.equal(
      waiting,
      2,
      'Both requests must start before the deadline and wait on the booking lock',
    );

    lock.stdin.end(
      expiryWins
        ? `select pg_sleep(greatest(0,extract(epoch from ${q(before.deadline)}::timestamptz-clock_timestamp())));\ncommit;\n`
        : 'commit;\n',
    );
    assert.equal((await exited)[0], 0);
    const [manual, worker] = await contenders;
    assert.equal(manual.status, 'fulfilled');
    assert.equal(worker.status, 'fulfilled');
    const state = effects(book);

    if (expiryWins) {
      const error = manual.value.body.error;
      assert.ok(
        ['response_window_closed', 'already_completed'].includes(error),
        'Late confirm must lose the race',
      );
      assert.equal(manual.value.status, 409);
      assert.equal(worker.value.stdout.trim(), 't');
      checkTransition(
        book,
        before,
        state,
        stage,
        'completed',
        null,
        stage === 'completed_by_barber'
          ? 'RULE-COMPLETE-02'
          : 'RULE-COMPLETE-04',
      );
      checkRelease(before, state);
      assertFault(await confirm(book), 409, 'already_completed');
    } else {
      assert.equal(manual.value.status, 200);
      assert.equal(worker.value.stdout.trim(), 'f');
      if (response === dispute) {
        checkTransition(
          book,
          before,
          state,
          stage,
          'disputed',
          users.clientA,
          'RULE-DISPUTE-02',
        );
        assertRawBody(
          state.earning,
          before.earning,
          'Dispute wins and holds the earning',
        );
      } else {
        checkTransition(
          book,
          before,
          state,
          stage,
          'completed',
          users.clientA,
          'RULE-COMPLETE-06',
        );
        checkRelease(before, state);
      }
    }
    assert.equal(
      sql(dueCall(book, stage, before.deadline)),
      'f',
      'A replay of stale due work no-ops',
    );
    assertRawBody(
      effects(book),
      state,
      'A duplicate worker cannot write any other effect',
    );
  } finally {
    if (!lock.stdin.writableEnded) lock.stdin.end('rollback;\n');
    await exited;
    rows.close();
  }
}

for (const stage of responseStages) {
  await race(fixture({ status: stage, deadlineSeconds: 30 }), stage, false);
  await race(
    fixture({ status: stage, deadlineSeconds: 30 }),
    stage,
    false,
    dispute,
  );
  for (let repeat = 0; repeat < 2; repeat++)
    await race(fixture({ status: stage, deadlineSeconds: 3 }), stage, true);
}
console.log(
  'PASS eight real races in two stages. Both calls wait on the request lock. Exactly one outcome wins.',
);

assert.equal(
  sql(
    `select relrowsecurity from pg_class where oid='private.booking_completion_outcome_events'::regclass;`,
  ),
  't',
);
for (const token of [
  null,
  client,
  tokens.clientB,
  tokens.barberA,
  tokens.admin,
  stack.SERVICE_ROLE_KEY,
]) {
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const denied = await apiJson(
      stack,
      '/rest/v1/booking_completion_outcome_events',
      token,
      {
        method,
        headers: { 'Accept-Profile': 'private', 'Content-Profile': 'private' },
        ...(method === 'POST' || method === 'PATCH' ? { body: '{}' } : {}),
      },
    );
    assert.ok(
      denied.status >= 400,
      'The private event table must not be reachable through the data API',
    );
  }
}
console.log(
  'PASS private outcome events have RLS and deny API reads and writes for every tested role',
);
