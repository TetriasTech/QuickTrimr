import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

import {
  latestDisputeNoticeResponseSchema,
  openDisputeResponseSchema,
} from '../../packages/validation/src/index.ts';

import { apiJson, assertRawBody } from './api-test-helpers.mjs';
import { completionFixtures } from './completion-fixtures.mjs';
import { sqlValue as q } from './core-fixtures.mjs';

const workdir = process.argv[2];
const { project, stack, users, tokens, fixture, sql, post, rpc } =
  await completionFixtures(workdir);
assert.equal(project, 'quicktrimr_dispute_test');
const details = {
  reasonCategory: 'service_not_provided',
  description: 'Synthetic report for the completion review.',
};
const admin = tokens.admin;
const client = tokens.clientA;
const open = (book, token = client, extra = {}) =>
  post(
    '/functions/v1/open-dispute',
    { bookingId: book.id, ...details, ...extra },
    token,
  );
const notice = (token = admin) => rpc('get_latest_dispute_notice', {}, token);
const adminSession = (p_operation) =>
  rpc('admin_dashboard_session', { p_operation }, admin);
const directOpen = (
  book,
  token,
  reason = details.reasonCategory,
  text = details.description,
) =>
  rpc(
    'open_booking_dispute',
    { p_booking_id: book.id, p_reason_category: reason, p_description: text },
    token,
  );
const fault = (actual, status, error) =>
  assertRawBody(actual, { status, body: { error } }, error);

function state(book) {
  return JSON.parse(
    sql(`select jsonb_build_object(
    'booking',jsonb_build_object('status',b.status,'deadline',b.client_respond_by),
    'earning',to_jsonb(e),
    'disputes',(select coalesce(jsonb_agg(to_jsonb(d)), '[]') from public.disputes d where d.booking_id=b.id),
    'history',(select coalesce(jsonb_agg(to_jsonb(h)), '[]') from public.booking_status_history h where h.booking_id=b.id),
    'audits',(select coalesce(jsonb_agg(to_jsonb(a)), '[]') from public.audit_logs a where
      (a.action='booking.disputed' and a.entity_id=b.id) or
      (a.action='dispute.opened' and a.entity_id in (select id from public.disputes where booking_id=b.id))),
    'adminNotices',(select coalesce(jsonb_agg(to_jsonb(n)), '[]') from private.dispute_admin_notice_events n
      join public.disputes d on d.id=n.dispute_id where d.booking_id=b.id),
    'barberNotices',(select coalesce(jsonb_agg(to_jsonb(n)), '[]') from private.booking_completion_outcome_events n
      where n.booking_id=b.id and n.status='disputed'),
    'releases',(select count(*) from public.audit_logs a where a.entity_id=e.id and a.action='earning.released')
  ) from public.bookings b left join public.barber_earnings e on e.booking_id=b.id where b.id=${q(book.id)};`),
  );
}

function assertOpened(book, before, response, role) {
  assert.equal(response.status, 200);
  const receipt = openDisputeResponseSchema.parse(response.body);
  const after = state(book);
  assert.deepEqual(after.booking, {
    status: 'disputed',
    deadline: before.booking.deadline,
  });
  assertRawBody(
    after.earning,
    before.earning,
    'Earning row and snapshot stay exactly as they were',
  );
  assert.deepEqual([after.earning.status, after.releases], ['pending', 0]);
  assert.equal(after.disputes.length, 1);
  const [saved] = after.disputes;
  assert.deepEqual(
    [saved.id, saved.reason_category, saved.description, saved.status],
    [receipt.disputeId, details.reasonCategory, details.description, 'open'],
  );
  assert.equal(after.history.length, before.history.length + 1);
  const history = after.history.find((row) => row.to_status === 'disputed');
  const actorId = role === 'admin' ? users.admin : users.clientA;
  assert.deepEqual(
    [history.actor_id, history.actor_role, history.from_status, history.reason],
    [actorId, role, before.booking.status, 'RULE-DISPUTE-02'],
  );
  assert.deepEqual(after.audits.map(({ action }) => action).sort(), [
    'booking.disputed',
    'dispute.opened',
  ]);
  for (const audit of after.audits) {
    assert.equal(audit.actor_id, actorId);
    assert.equal(audit.actor_role, role);
    assert.equal(JSON.stringify(audit).includes(details.description), false);
  }
  assertRawBody(
    after.adminNotices,
    [{ dispute_id: saved.id, created_at: saved.created_at }],
    'Minimal dispute notice',
  );
  assertRawBody(
    after.barberNotices,
    [
      {
        status_history_id: history.id,
        booking_id: book.id,
        barber_id: users.barberA,
        status: 'disputed',
        created_at: saved.created_at,
      },
    ],
    'Existing minimal barber notification intent',
  );
  return saved.id;
}

const probe = fixture({ status: 'completed_by_barber', deadlineSeconds: 120 });
assert.equal((await open(probe, null)).status, 401);
assert.equal((await open(probe, 'invalid.jwt.value')).status, 401);
for (const token of [tokens.clientB, tokens.barberA, tokens.barberB, admin]) {
  fault(await open(probe, token), 403, 'forbidden');
  assert.equal((await directOpen(probe, token)).status, 403);
  const denied = await notice(token);
  assert.equal(denied.status, 403);
  assert.equal(denied.body.message, 'forbidden');
  assert.equal('notice' in denied.body, false);
}
for (const token of [stack.ANON_KEY, stack.SERVICE_ROLE_KEY]) {
  assert.ok([401, 403].includes((await notice(token)).status));
  assert.ok([401, 403].includes((await directOpen(probe, token)).status));
}

for (const token of [
  client,
  tokens.clientB,
  tokens.barberA,
  admin,
  stack.SERVICE_ROLE_KEY,
]) {
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    const report = await apiJson(
      stack,
      '/rest/v1/dispute_admin_notice_events',
      token,
      {
        method,
        headers: {
          [method === 'GET' ? 'accept-profile' : 'content-profile']: 'private',
        },
        ...(method === 'POST' || method === 'PATCH' ? { body: '{}' } : {}),
      },
    );
    assert.equal(report.status, 406);
    assert.equal(report.body.code, 'PGRST106');
  }
}
assert.equal(
  sql(
    "select relrowsecurity from pg_class where oid='private.dispute_admin_notice_events'::regclass",
  ),
  't',
);
assert.equal(
  sql(`select bool_and(not has_table_privilege(role,'private.dispute_admin_notice_events',
  'select,insert,update,delete,truncate')) from unnest(array['anon','authenticated','service_role']) role;`),
  't',
);
assertRawBody(
  await adminSession('open'),
  { status: 200, body: { status: 'active', userId: users.admin } },
  'Verified dashboard session',
);

const priorFixture = workdir + '/prior-dispute.json';
if (existsSync(priorFixture)) {
  const { disputeId, createdAt } = JSON.parse(
    readFileSync(priorFixture, 'utf8'),
  );
  assert.equal(
    sql(
      `select created_at from private.dispute_admin_notice_events where dispute_id=${q(disputeId)};`,
    ),
    createdAt,
  );
  assertRawBody(
    await notice(),
    { status: 200, body: { notice: { disputeId, status: 'open' } } },
    'Pre-existing dispute is visible after upgrade',
  );
  console.log(
    'PASS migration backfills the pre-existing client dispute and retains its original opening time',
  );
}
console.log(
  'PASS role and session checks, JWT metadata denial, foreign client denial and private notice RLS for every API verb',
);

for (const token of [client, admin]) {
  const invalid = await open(probe, token, {
    reasonCategory: ' \t\n',
    description: 84,
  });
  assert.equal(invalid.status, 422);
  assert.deepEqual(Object.keys(invalid.body.fields).sort(), [
    'description',
    'reasonCategory',
  ]);
  const extra = await open(probe, token, {
    role: 'admin',
    earningStatus: 'paid_out',
  });
  assert.equal(extra.status, 422);
  assert.ok(extra.body.fields._request);
  assert.equal((await directOpen(probe, token, ' \t ', null)).status, 422);
}
const deniedDetails = await rpc('get_latest_dispute_notice', {}, client);
assert.equal(deniedDetails.status, 403);

for (const stage of ['completed_by_barber', 'completion_prompt_sent']) {
  const book = fixture({ status: stage, deadlineSeconds: 120 });
  const before = state(book);
  assertOpened(
    book,
    before,
    await directOpen(
      book,
      client,
      '  ' + details.reasonCategory,
      details.description + '\t\n',
    ),
    'client',
  );
  for (const deadlineSeconds of [0, -1]) {
    const late = fixture({ status: stage, deadlineSeconds });
    const unchanged = state(late);
    fault(await open(late), 409, 'dispute_window_closed');
    assertRawBody(state(late), unchanged, 'Late client cannot hold an earning');
    assertOpened(late, unchanged, await open(late, admin), 'admin');
  }
}
const boundary = '2030-01-01T00:00:00Z';
assert.equal(
  sql(`select private.booking_response_window_open(${q(boundary)}, ${q(boundary)}::timestamptz - interval '1 microsecond'),
  private.booking_response_window_open(${q(boundary)}, ${q(boundary)}),
  private.booking_response_window_open(${q(boundary)}, ${q(boundary)}::timestamptz + interval '1 microsecond');`),
  't|f|f',
);
console.log(
  'PASS both client windows, exact cutoff comparison and unchanged 409; admin can intervene after cutoff while earning is pending',
);

for (const status of ['paid_confirmed', 'on_the_way', 'arrived']) {
  const early = fixture({ status });
  const before = state(early);
  fault(await open(early), 409, 'dispute_window_closed');
  assertOpened(early, before, await open(early, admin), 'admin');
}
const invalidCases = [
  fixture({ status: 'accepted_pending_payment', captured: false }),
  fixture({ status: 'completed' }),
  fixture({ status: 'cancelled' }),
  fixture({ status: 'refunded' }),
  fixture({ status: 'admin_resolved' }),
  fixture({ requestStatus: 'cancelled' }),
  fixture({ proof: false }),
  fixture({ captured: false }),
];
for (const payout of [
  'available',
  'queued_for_payout',
  'paid_out',
  'reversed',
]) {
  const book = fixture();
  sql(
    `update public.barber_earnings set status=${q(payout)},available_at=now() where booking_id=${q(book.id)};`,
  );
  invalidCases.push(book);
}
const partial = fixture();
sql(
  `update public.payments set status='partially_refunded',refunded_cents=1 where id=${q(partial.payment)};`,
);
invalidCases.push(partial);
for (const book of invalidCases) {
  const before = state(book);
  fault(await open(book, admin), 409, 'invalid_status_transition');
  assertRawBody(state(book), before, 'Ineligible admin call changes nothing');
}
fault(
  await open({ id: randomUUID() }, admin),
  409,
  'invalid_status_transition',
);
console.log(
  'PASS admin can open pre-window disputes; terminal, uncaptured, refunded, unaccepted and released cases are rejected',
);

for (let repetition = 0; repetition < 3; repetition++) {
  const book = fixture({ status: 'completed_by_barber', deadlineSeconds: 120 });
  const before = state(book);
  const contenders = [admin, client, admin, client, admin, client];
  const results = await Promise.all(
    contenders.map((token) => open(book, token)),
  );
  const winner = results.findIndex((result) => result.status === 200);
  assert.ok(winner >= 0);
  const disputeId = assertOpened(
    book,
    before,
    results[winner],
    contenders[winner] === admin ? 'admin' : 'client',
  );
  for (const [index, response] of results.entries()) {
    if (index !== winner) fault(response, 409, 'dispute_already_open');
  }
  const release = await rpc(
    'release_barber_earning',
    { p_earning_id: before.earning.id },
    stack.SERVICE_ROLE_KEY,
  );
  assert.equal(release.status, 409);
  assert.equal(release.body.message, 'dispute_open');
  sql(
    `update public.disputes set status='under_review' where id=${q(disputeId)};`,
  );
  fault(await open(book, admin), 409, 'dispute_already_open');
  sql(`do $verify$ declare name text;
    begin
      insert into public.disputes(booking_id,status) values(${q(book.id)},'open');
      raise exception 'duplicate active dispute accepted';
    exception when unique_violation then
      get stacked diagnostics name=constraint_name;
      if name <> 'disputes_one_active_per_booking_idx' then raise; end if;
    end $verify$;`);
}
console.log(
  'PASS 18 parallel client/admin requests, one hold and notice per booking, same database constraint rejects direct duplicates',
);

async function waitForLock(procedure) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const waiting = sql(`select exists(select from pg_stat_activity
      where pid<>pg_backend_pid() and wait_event_type='Lock'
      and position(${q(procedure)} in query)>0);`);
    if (waiting === 't') return;
    await delay(35);
  }
  assert.fail('The contender did not reach the shared booking request lock.');
}

for (const stage of ['completed_by_barber', 'completion_prompt_sent']) {
  for (const [first, second] of [
    ['admin', 'worker'],
    ['worker', 'admin'],
  ]) {
    const book = fixture({ status: stage, deadlineSeconds: -1 });
    const before = state(book);
    const worker =
      stage === 'completed_by_barber'
        ? 'auto-complete-after-barber-complete-timeout'
        : 'auto-complete-after-final-prompt';
    const invoke = {
      admin: () => open(book, admin),
      worker: () =>
        post(
          '/functions/v1/' + worker,
          { bookingId: book.id },
          stack.SERVICE_ROLE_KEY,
        ),
    };
    const procedures = {
      admin: 'open_booking_dispute',
      worker: worker.replaceAll('-', '_'),
    };
    const holder = spawn(
      'docker',
      [
        'exec',
        '-i',
        'supabase_db_' + project,
        'psql',
        '-XqAt',
        '-U',
        'postgres',
        '-d',
        'postgres',
        '-v',
        'ON_ERROR_STOP=1',
      ],
      {
        stdio: ['pipe', 'pipe', 'ignore'],
      },
    );
    const exited = once(holder, 'exit');
    const lines = createInterface({ input: holder.stdout });
    let a, b;
    try {
      holder.stdin.write(
        `begin; select 1 from public.booking_requests where id=${q(book.request)} for update;\n`,
      );
      assert.equal((await lines[Symbol.asyncIterator]().next()).value, '1');
      a = invoke[first]();
      await waitForLock(procedures[first]);
      b = invoke[second]();
      await waitForLock(procedures[second]);
      holder.stdin.end('commit;\n');
      const [winner, loser] = await Promise.all([a, b]);
      assert.equal(winner.status, 200);
      if (first === 'admin') {
        assertOpened(book, before, winner, 'admin');
        assertRawBody(
          loser,
          {
            status: 200,
            body: {
              bookingId: book.id,
              applied: false,
              status: 'disputed',
              earningStatus: 'pending',
            },
          },
          'Worker rechecks the won dispute',
        );
      } else {
        assert.equal(winner.body.applied, true);
        fault(loser, 409, 'invalid_status_transition');
        const completed = state(book);
        assert.deepEqual(
          [
            completed.booking.status,
            completed.earning.status,
            completed.releases,
            completed.disputes,
            completed.adminNotices,
          ],
          ['completed', 'available', 1, [], []],
        );
      }
    } finally {
      if (!holder.stdin.writableEnded) holder.stdin.end('rollback;\n');
      await exited;
      await Promise.allSettled([a, b].filter(Boolean));
      lines.close();
    }
  }
}
console.log(
  'PASS four real admin-versus-worker lock races, both stages and both winners, with one financial outcome',
);

const latest = fixture();
const disputeId = assertOpened(
  latest,
  state(latest),
  await open(latest, admin, {
    reasonCategory: ' ' + details.reasonCategory + ' ',
    description: ' ' + details.description + ' ',
  }),
  'admin',
);
assertRawBody(
  latestDisputeNoticeResponseSchema.parse((await notice()).body),
  { notice: { disputeId, status: 'open' } },
  'Latest notice contains only its reference and status',
);
sql(
  `update public.disputes set status='under_review' where id=${q(disputeId)};`,
);
assertRawBody(
  (await notice()).body,
  { notice: { disputeId, status: 'under_review' } },
  'Notice reads current status',
);
sql(
  `update public.disputes set status='resolved_operational' where id=${q(disputeId)};`,
);
const previous = latestDisputeNoticeResponseSchema.parse((await notice()).body);
assert.ok(
  previous.notice && previous.notice.disputeId !== disputeId,
  'Resolved case gives way to previous active notice',
);
assert.equal(
  sql(
    `select count(*) from private.dispute_admin_notice_events where dispute_id=${q(disputeId)};`,
  ),
  '1',
);
sql(`do $verify$ begin
  update private.dispute_admin_notice_events set created_at=now() where dispute_id=${q(disputeId)};
  raise exception 'amended immutable notice';
  exception when sqlstate '55000' then null;
end $verify$;`);
assert.equal((await adminSession('close')).body.status, 'expired');
fault(await open(probe, admin), 403, 'forbidden');
assert.equal((await notice(admin)).status, 403);
console.log(
  'PASS newest active notice, current status, fallback after resolution, immutable event and closed-session denial',
);
