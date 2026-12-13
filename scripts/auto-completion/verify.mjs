import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { clientBookingDetailSchema } from '../../packages/validation/src/index.ts';
import { apiJson, assertRawBody } from '../db/api-test-helpers.mjs';
import { completionFixtures } from '../db/completion-fixtures.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';

const { stack, sql, users, tokens, fixture, post, rpc } =
  await completionFixtures(process.argv[2]);
const service = stack.SERVICE_ROLE_KEY;
const worker = {
  barber: 'auto-complete-after-barber-complete-timeout',
  warning: 'send-final-completion-prompt',
  final: 'auto-complete-after-final-prompt',
};
const call = (stage, book, token = service, extra = {}) =>
  post(
    '/functions/v1/' + worker[stage],
    { bookingId: book.id, ...extra },
    token,
  );
const warningSeconds =
  Number(
    sql(
      "select private.booking_completion_interval('no_action_warning_hours')",
    ),
  ) * 3600;
const windowMinutes = Number(
  sql("select private.booking_completion_interval('final_dispute_window_min')"),
);
const config = JSON.parse(
  sql('select private.booking_auto_completion_config()'),
);
const windowSeconds = windowMinutes * 60;
const dueWarning = (options = {}) =>
  fixture({ appointmentSeconds: -warningSeconds - 1, ...options });

function state(book) {
  return JSON.parse(
    sql(`select jsonb_build_object(
    'status', b.status, 'warningDueAt', b.completion_warning_due_at,
    'deadline', b.client_respond_by, 'earningId', e.id, 'earning', e.status, 'availableAt', e.available_at,
    'amounts', jsonb_build_array(e.gross_cents,e.commission_cents,e.barber_net_cents),
    'releases', (select count(*) from public.audit_logs a where a.entity_id=e.id and a.action='earning.released'),
    'warningAudit', (select count(*) from public.audit_logs a where a.entity_id=b.id
      and a.action='booking.completion_prompt_sent' and a.actor_id is null and a.actor_role is null),
    'event', (select to_jsonb(f) from private.booking_final_prompt_events f where f.booking_id=b.id),
    'history', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'status',to_status,'actorId',actor_id,
      'actorRole',actor_role,'reason',reason,'at',created_at) order by created_at), '[]')
      from public.booking_status_history where booking_id=b.id)
    ) from public.bookings b left join public.barber_earnings e on e.booking_id=b.id where b.id=${q(book.id)};`),
  );
}

async function detail(book, token = tokens.clientA) {
  const response = await rpc(
    'get_client_booking',
    { p_booking_id: book.id, p_include_completion: true },
    token,
  );
  assert.equal(response.status, 200);
  return clientBookingDetailSchema.parse(response.body);
}

const setJobs = (primary, reconcile) =>
  sql(`select cron.alter_job(jobid, active := case when jobname = 'quicktrimr.auto_completion.primary'
    then ${primary} else ${reconcile} end) from cron.job where jobname like 'quicktrimr.auto_completion.%';`);

const fault = (response, status, error) =>
  assertRawBody(response, { status, body: { error } }, error);

function assertRelease(book, before, rule) {
  const after = state(book);
  assert.deepEqual(
    [
      after.status,
      after.earning,
      after.earningId,
      after.amounts,
      after.releases,
    ],
    ['completed', 'available', before.earningId, [4503, 900, 3603], 1],
  );
  assert.ok(Date.parse(after.availableAt) >= Date.parse(after.deadline));
  const completions = after.history.filter(
    (entry) => entry.status === 'completed',
  );
  assert.equal(completions.length, 1);
  assert.deepEqual(
    [completions[0].actorId, completions[0].actorRole, completions[0].reason],
    [null, null, rule],
  );
  assert.ok(Date.parse(completions[0].at) >= Date.parse(after.deadline));
  if (rule === 'RULE-COMPLETE-04') {
    assert.ok(after.event);
    assert.ok(
      Date.parse(after.event.published_at) < Date.parse(completions[0].at),
    );
    assert.equal(after.event.client_respond_by, after.deadline);
  }
}

// Keep the installed scheduler idle while direct worker calls race.
setJobs(false, false);
const probe = fixture();
for (const stage of Object.keys(worker)) {
  assert.equal((await call(stage, probe, null)).status, 401);
  assert.equal((await call(stage, probe, 'invalid.jwt.value')).status, 401);
  for (const token of [
    stack.ANON_KEY,
    tokens.clientA,
    tokens.clientB,
    tokens.barberA,
    tokens.admin,
  ]) {
    fault(await call(stage, probe, token), 403, 'forbidden');
    assert.equal(
      (
        await rpc(
          worker[stage].replaceAll('-', '_'),
          { p_booking_id: probe.id },
          token,
        )
      ).status,
      token === stack.ANON_KEY ? 401 : 403,
    );
  }
  const malformed = await call(stage, { id: 'not-a-booking-id' });
  assert.equal(malformed.status, 422);
  assert.ok(malformed.body.fields.bookingId);
  const overridden = await call(stage, probe, service, {
    deadline: '2000-01-01Z',
    amountCents: 1,
  });
  assert.equal(overridden.status, 422);
  assert.ok(overridden.body.fields._request);
  fault(await call(stage, { id: randomUUID() }), 404, 'not_found');
}
for (const table of [
  'booking_final_prompt_events',
  'booking_auto_completion_runs',
]) {
  assert.equal(
    sql(
      `select relrowsecurity from pg_class where oid='private.${table}'::regclass;`,
    ),
    't',
  );
  assert.equal(
    sql(`select bool_and(not has_table_privilege(role, 'private.${table}', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
    from unnest(array['anon','authenticated','service_role']) role;`),
    't',
  );
  for (const token of [
    tokens.clientA,
    tokens.clientB,
    tokens.barberA,
    tokens.admin,
    service,
  ]) {
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const result = await apiJson(stack, '/rest/v1/' + table, token, {
        method,
        headers: {
          [method === 'GET' ? 'accept-profile' : 'content-profile']: 'private',
        },
        ...(method === 'POST' || method === 'PATCH' ? { body: '{}' } : {}),
      });
      assert.equal(result.status, 406);
      assert.equal(result.body.code, 'PGRST106');
    }
  }
}
console.log(
  'PASS all three protected workers, direct RPC denial, field errors, and private RLS tables denied for every API verb',
);

for (const type of ['scheduled', 'available_now']) {
  const book = fixture({
    bookingType: type,
    appointmentSeconds: -warningSeconds + 3600,
    capturedSeconds: -warningSeconds + 3600,
  });
  assert.equal(
    sql(`select b.completion_warning_due_at = (case when r.booking_type = 'scheduled' then r.scheduled_for else event.created_at end)
    + make_interval(secs => ${warningSeconds}) from public.bookings b join public.booking_requests r on r.id=b.request_id
    join private.payment_capture_events event on event.booking_id=b.id where b.id=${q(book.id)};`),
    't',
  );
  assert.equal((await call('warning', book)).body.applied, false);
  assert.deepEqual(
    [state(book).status, state(book).event],
    ['paid_confirmed', null],
  );

  const late = dueWarning({
    bookingType: type,
    capturedSeconds: -warningSeconds - 3600,
  });
  const attempts = await Promise.all(
    Array.from({ length: 4 }, () => call('warning', late)),
  );
  assert.ok(attempts.every((attempt) => attempt.status === 200));
  assert.equal(attempts.filter(({ body }) => body.applied).length, 1);
  const published = state(late);
  assert.deepEqual(
    [
      published.status,
      published.earning,
      published.warningAudit,
      published.releases,
    ],
    ['completion_prompt_sent', 'pending', 1, 0],
  );
  const [entry] = published.history;
  assert.deepEqual(
    [entry.actorId, entry.actorRole, entry.reason],
    [null, null, 'RULE-COMPLETE-04'],
  );
  assertRawBody(
    published.event,
    {
      booking_id: late.id,
      client_id: users.clientA,
      status_history_id: entry.id,
      published_at: entry.at,
      client_respond_by: published.deadline,
    },
    'Minimal immutable warning event belongs to the booking owner',
  );
  assert.equal(
    sql(`select extract(epoch from client_respond_by-published_at)::integer
    from private.booking_final_prompt_events where booking_id=${q(late.id)};`),
    String(windowSeconds),
  );
  assert.ok(
    Date.parse(published.event.published_at) >=
      Date.parse(published.warningDueAt),
  );
  assert.equal(
    (await detail(late)).completion?.clientRespondBy,
    published.deadline,
  );
  assert.equal(
    (await rpc('get_client_booking', { p_booking_id: late.id }, tokens.clientB))
      .status,
    404,
  );
  assert.equal((await call('final', late)).body.applied, false);
  assertRawBody(
    state(late),
    published,
    'Early final check leaves credit pending and preserves the warning',
  );
}
console.log(
  'PASS both warning anchors, four concurrent publishers per type, owner-only display, and full configured window from publication',
);

for (const [stage, status, rule] of [
  ['barber', 'completed_by_barber', 'RULE-COMPLETE-02'],
  ['final', 'completion_prompt_sent', 'RULE-COMPLETE-04'],
]) {
  for (let repetition = 0; repetition < 3; repetition++) {
    const book = fixture({ status, deadlineSeconds: -1 });
    const before = state(book);
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => call(stage, book)),
    );
    assert.ok(attempts.every((attempt) => attempt.status === 200));
    assert.equal(attempts.filter(({ body }) => body.applied).length, 1);
    assertRelease(book, before, rule);
  }
  const early = fixture({ status, deadlineSeconds: 120 });
  assert.equal((await call(stage, early)).body.applied, false);
  const open = fixture({ status, deadlineSeconds: -1 });
  sql(
    `insert into public.disputes(booking_id,status) values(${q(open.id)},'open');`,
  );
  const held = state(open);
  fault(await call(stage, open), 409, 'dispute_open');
  assertRawBody(
    state(open),
    held,
    'A dispute on an otherwise due booking blocks release',
  );
  sql(`update public.bookings set status='disputed' where id=${q(open.id)};`);
  for (const intervening of ['disputed', 'cancelled', 'completed']) {
    const changed = fixture({ status, deadlineSeconds: -1 });
    sql(
      `update public.bookings set status=${q(intervening)} where id=${q(changed.id)}`,
    );
    const before = state(changed);
    assert.equal((await call(stage, changed)).body.applied, false);
    assertRawBody(
      state(changed),
      before,
      'Intervening state survives stale work',
    );
  }
}
const withoutEvent = fixture({
  status: 'completion_prompt_sent',
  deadlineSeconds: -1,
  publicationProof: false,
});
const mismatched = fixture({
  status: 'completion_prompt_sent',
  deadlineSeconds: -1,
});
sql(
  `update public.bookings set client_respond_by=client_respond_by-interval '1 second' where id=${q(mismatched.id)};`,
);
for (const book of [withoutEvent, mismatched]) {
  const before = state(book);
  assert.equal((await call('final', book)).body.applied, false);
  assertRawBody(
    state(book),
    before,
    'Absent or mismatched immutable proof blocks release',
  );
}
const unverified = dueWarning({ proof: false });
fault(await call('warning', unverified), 409, 'completion_timing_unavailable');
assert.equal(state(unverified).event, null);
sql(
  `update public.bookings set status='cancelled' where id in (${q(withoutEvent.id)},${q(mismatched.id)},${q(unverified.id)});`,
);
console.log(
  'PASS 30 parallel release attempts across both stages, one earning release per booking, and no release after disputes, stale work or missing evidence',
);

const recovered = dueWarning();
const original = state(recovered);
sql(
  `update public.bookings set completion_warning_due_at=null where id=${q(recovered.id)};`,
);
const rolledBack = fixture({
  status: 'completed_by_barber',
  deadlineSeconds: -1,
});
sql(
  `begin; select private.run_booking_auto_completion('reconcile'); rollback;`,
);
assert.equal(state(rolledBack).earning, 'pending');
assert.equal(state(recovered).event, null);
sql("select private.run_booking_auto_completion('reconcile');");
assert.equal(state(rolledBack).earning, 'available');
const restored = state(recovered);
assert.equal(restored.warningDueAt, original.warningDueAt);
assert.equal(restored.earning, 'pending');
assert.equal(restored.status, 'completion_prompt_sent');
assert.equal(
  sql(`select extract(epoch from client_respond_by-published_at)::integer
  from private.booking_final_prompt_events where booking_id=${q(recovered.id)};`),
  String(windowSeconds),
);
console.log(
  'PASS reconciliation reconstructs the warning deadline, preserves a full response window and rediscovers rolled-back claims',
);

// Drive both paths using installed cron and real elapsed time. The final window
// is shortened on this disposable test stack only. The production interval is
// checked above and restored immediately after publication.
const scheduledBarber = fixture({
  status: 'completed_by_barber',
  deadlineSeconds: config.sweepSeconds,
});
const scheduledWarning = dueWarning();
const barberBefore = state(scheduledBarber);
const finalBefore = state(scheduledWarning);
async function waitFor(status, book, outerSeconds) {
  const stop = Date.now() + outerSeconds * 1000;
  while (Date.now() < stop) {
    const next = state(book);
    if (next.status === status) return next;
    await delay(550);
  }
  assert.fail(`Timed out waiting for scheduled state ${status}`);
}
try {
  sql(
    "update private.platform_config set value='1' where key='final_dispute_window_min';",
  );
  setJobs(true, false);
  const published = await waitFor(
    'completion_prompt_sent',
    scheduledWarning,
    config.overdueSeconds,
  );
  assert.equal(
    Date.parse(published.deadline) - Date.parse(published.event.published_at),
    60000,
  );
  assert.equal(published.earning, 'pending');
  sql(
    `update private.platform_config set value=${q(String(windowMinutes))}::jsonb where key='final_dispute_window_min';`,
  );
  await waitFor('completed', scheduledBarber, config.overdueSeconds);
  await waitFor('completed', scheduledWarning, 60 + config.overdueSeconds);
  assertRelease(scheduledBarber, barberBefore, 'RULE-COMPLETE-02');
  assertRelease(scheduledWarning, finalBefore, 'RULE-COMPLETE-04');
  assert.equal((await detail(scheduledBarber)).status, 'completed');
  assert.equal((await detail(scheduledWarning)).status, 'completed');
  console.log(
    'PASS real pg_cron publishes and completes both paths, including stored 60-second test window, with both outcomes visible in the client booking API',
  );
} finally {
  setJobs(false, false);
  sql(
    `update private.platform_config set value=${q(String(windowMinutes))}::jsonb where key='final_dispute_window_min';`,
  );
}
