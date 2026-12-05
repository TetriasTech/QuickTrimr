import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { BOOKING_STATUS } from '../../packages/shared/src/index.ts';
import { adminOverrideBookingStatusResponseSchema } from '../../packages/validation/src/contracts/admin-bookings.ts';

import { assertRawBody } from './api-test-helpers.mjs';

const operation = 'admin_override_booking_status';
const reason = 'Synthetic QA: the completion workflow missed its deadline.';
const input = (id) => ({
  p_booking_id: id,
  p_to_status: 'completed',
  p_reason: reason,
});

function assertError({ status, body }, expected, code, details = null) {
  assert.equal(status, expected, 'Override rejection status');
  assertRawBody(
    body,
    {
      code: expected === 403 ? '42501' : 'PT' + expected,
      message: code,
      details,
      hint: null,
    },
    'Safe typed override rejection',
  );
}

export async function assertBookingOverrideDenied(
  rpc,
  token,
  bookingId,
  signedIn = true,
) {
  const result = await rpc(operation, token, input(bookingId));
  if (signedIn) {
    assertError(result, 403, 'forbidden');
    return;
  }
  assert.ok(
    [401, 403].includes(result.status),
    'Missing or service identity denied.',
  );
  assertRawBody(
    Object.keys(result.body).sort(),
    ['code', 'details', 'hint', 'message'],
    'Denial fields',
  );
  assert.equal(result.body.details, null);
  assert.equal(result.body.hint, null);
}

export async function verifyBookingOverride({
  page,
  rpc,
  localSql,
  token,
  serviceToken,
  nonAdminTokens,
  client,
  barber,
  admin,
}) {
  const sql = await readFile(
    new URL('./fixtures/admin-booking-override.sql', import.meta.url),
    'utf8',
  );
  const ids = JSON.parse(
    localSql(sql, ['-v', 'client=' + client.id, '-v', 'barber=' + barber.id]),
  );
  const override = (id, fields = {}) =>
    rpc(operation, token, { ...input(id), ...fields });
  const sqlArgs = (id) => ['-v', 'booking=' + id];
  const readState = (id) =>
    JSON.parse(
      localSql(
        `
    select jsonb_build_object(
      'status', b.status, 'earningStatus', e.status, 'net', e.barber_net_cents,
      'isAvailable', e.available_at is not null, 'refundCents', p.refunded_cents,
      'history', (select jsonb_agg(jsonb_build_object(
        'actorId', actor_id, 'actorRole', actor_role, 'reason', reason, 'fromStatus', from_status
      )) from public.booking_status_history where booking_id = b.id and to_status = 'completed'),
      'audits', (select jsonb_agg(jsonb_build_object(
        'id', id, 'actorId', actor_id, 'actorRole', actor_role, 'reason', reason,
        'before', previous_value, 'after', new_value
      )) from public.audit_logs where entity_id = b.id and action = 'booking.completed'),
      'releases', (select count(*) from public.audit_logs where entity_id = e.id and action = 'earning.released'),
      'events', (select count(*) from private.booking_completion_outcome_events where booking_id = b.id),
      'captures', (select count(*) from private.payment_capture_events where booking_id = b.id)
    )
    from public.bookings b join public.barber_earnings e on e.booking_id = b.id
    join public.payments p on p.booking_id = b.id where b.id = :'booking'::uuid;
  `,
        sqlArgs(id),
      ),
    );
  const assertCompleted = (id, before, attribution, auditId) => {
    const state = readState(id);
    assertRawBody(
      state,
      {
        status: 'completed',
        earningStatus: 'available',
        net: 3603,
        isAvailable: true,
        refundCents: 0,
        history: [{ ...attribution, fromStatus: before }],
        audits: [
          {
            ...attribution,
            id: auditId ?? state.audits?.[0]?.id,
            before: { status: before },
            after: { status: 'completed' },
          },
        ],
        releases: 1,
        events: 1,
        captures: 1,
      },
      'One atomic completion, attributed audit, release and notification; original capture and cents preserved',
    );
  };
  const assertReceipt = ({ status, body }, bookingId) => {
    assert.equal(status, 200, 'Permitted completion succeeds');
    const receipt = adminOverrideBookingStatusResponseSchema.safeParse(body);
    assert.ok(
      receipt.success && receipt.data.bookingId === bookingId,
      'Strict completion receipt',
    );
    return receipt.data.auditLogId;
  };
  const adminAttribution = { actorId: admin.id, actorRole: 'admin', reason };

  const dueId = ids['matrix-completed_by_barber'];
  await Promise.all(
    nonAdminTokens.map((identity) =>
      assertBookingOverrideDenied(rpc, identity, dueId),
    ),
  );
  await assertBookingOverrideDenied(rpc, undefined, dueId, false);
  await assertBookingOverrideDenied(rpc, serviceToken, dueId, false);
  assert.equal(
    localSql(`
      select not exists (select from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'private'
          and p.proname in ('finish_paid_booking_with_actor', 'record_completion_outcome_with_audit', 'booking_completion_is_due')
          and (has_function_privilege('anon', p.oid, 'execute')
            or has_function_privilege('authenticated', p.oid, 'execute')
            or has_function_privilege('service_role', p.oid, 'execute')));
    `),
    't',
    'Only the guarded entry point is callable.',
  );
  assert.equal(
    localSql(
      `
      select private.booking_completion_is_due(b, b.client_respond_by)
        and not private.booking_completion_is_due(b, b.client_respond_by - interval '1 microsecond')
      from public.bookings b where id = :'booking'::uuid;
    `,
      sqlArgs(dueId),
    ),
    't',
    'The saved deadline is inclusive.',
  );

  const allowed = new Set(['completed_by_barber', 'completion_prompt_sent']);
  for (const from of BOOKING_STATUS) {
    const id = ids['matrix-' + from];
    const before = readState(id);
    await Promise.all(
      BOOKING_STATUS.map(async (toStatus) => {
        if (toStatus === 'completed' && allowed.has(from)) return;
        assertError(
          await override(id, { p_to_status: toStatus }),
          409,
          'transition_not_allowed',
        );
      }),
    );
    assertRawBody(
      readState(id),
      before,
      'Invalid targets and sources leave all effects unchanged',
    );
  }
  assertError(await override(randomUUID()), 404, 'not_found');
  const withoutReason = { p_booking_id: dueId, p_to_status: 'completed' };
  assertError(
    await rpc(operation, token, withoutReason),
    422,
    'validation_failed',
    'reason',
  );
  for (const value of ['', ' \t\n ', null]) {
    assertError(
      await override(dueId, { p_reason: value }),
      422,
      'validation_failed',
      'reason',
    );
  }
  for (const [fixtures, code] of [
    [
      ['future', 'no-deadline', 'unpublished', 'wrong-proof', 'non-accepted'],
      'transition_not_allowed',
    ],
    [['open', 'under_review'], 'dispute_open'],
    [
      ['review-hold', 'unverified', 'refund', 'earning-mismatch'],
      'invalid_status_transition',
    ],
  ]) {
    for (const name of fixtures) {
      const before = readState(ids[name]);
      assertError(await override(ids[name]), 409, code);
      assertRawBody(
        readState(ids[name]),
        before,
        'Rejection rolls back all booking, audit, notice and earning effects',
      );
    }
  }
  for (const from of allowed) {
    const id = ids['matrix-' + from];
    const auditId = assertReceipt(
      await override(id, { p_reason: ' \t' + reason + '\n ' }),
      id,
    );
    assertError(await override(id), 409, 'transition_not_allowed');
    assertCompleted(id, from, adminAttribution, auditId);
  }

  const duplicate = ids['race-admin'];
  const submissions = await Promise.all([
    override(duplicate),
    override(duplicate),
  ]);
  assertRawBody(
    submissions.map((result) => result.status).sort(),
    [200, 409],
    'Two admin requests have one winner',
  );
  const adminReceipt = submissions.find((result) => result.status === 200);
  assertError(
    submissions.find((result) => result.status === 409),
    409,
    'transition_not_allowed',
  );
  assertCompleted(
    duplicate,
    'completed_by_barber',
    adminAttribution,
    assertReceipt(adminReceipt, duplicate),
  );
  for (const [id, from, worker, rule] of [
    [
      ids['race-worker'],
      'completed_by_barber',
      'auto_complete_after_barber_complete_timeout',
      'RULE-COMPLETE-02',
    ],
    [
      ids['race-final-worker'],
      'completion_prompt_sent',
      'auto_complete_after_final_prompt',
      'RULE-COMPLETE-04',
    ],
  ]) {
    const [adminResult, workerResult] = await Promise.all([
      override(id),
      rpc(worker, serviceToken, { p_booking_id: id }),
    ]);
    assert.equal(workerResult.status, 200);
    if (workerResult.body.applied) {
      assertError(adminResult, 409, 'transition_not_allowed');
      assertCompleted(id, from, {
        actorId: null,
        actorRole: null,
        reason: rule,
      });
    } else {
      assertCompleted(
        id,
        from,
        adminAttribution,
        assertReceipt(adminResult, id),
      );
    }
  }

  const evidence = resolve(
    import.meta.dirname,
    '../../docs/qa/evidence/P5-T05',
  );
  await mkdir(evidence, { recursive: true });
  const origin = new URL(page.url()).origin;
  const bookingPath = (id) => '/bookings/' + id;
  const navigate = (id) => page.goto(origin + bookingPath(id));
  const capture = (name) =>
    page.screenshot({
      path: resolve(evidence, name + '.png'),
      fullPage: name === 'completed',
    });
  const open = page.getByRole('button', {
    name: 'Complete overdue booking',
    exact: true,
  });
  const dialog = page.getByRole('dialog', {
    name: 'Complete overdue booking?',
  });
  const confirm = dialog.getByRole('button', {
    name: 'Complete booking',
    exact: true,
  });
  const textbox = dialog.getByRole('textbox', { name: 'Reason (required)' });
  for (const name of ['future', 'unpublished', 'wrong-proof']) {
    await navigate(ids[name]);
    assert.equal(
      await open.count(),
      0,
      'Page does not offer early or unproved completion',
    );
  }

  const customerCompletion = await rpc(
    'confirm_booking_complete_by_client',
    nonAdminTokens[0],
    { p_booking_id: ids.future },
  );
  assert.equal(customerCompletion.status, 200);
  assertCompleted(ids.future, 'completed_by_barber', {
    actorId: client.id,
    actorRole: 'client',
    reason: 'RULE-COMPLETE-06',
  });

  const disputed = await rpc('open_booking_dispute', token, {
    p_booking_id: ids['admin-dispute'],
    p_reason_category: 'service_not_delivered',
    p_description: 'Synthetic QA dispute',
  });
  assert.equal(disputed.status, 200);
  const heldState = readState(ids['admin-dispute']);
  assert.equal(heldState.status, 'disputed');
  assert.equal(heldState.earningStatus, 'pending');
  assert.equal(heldState.events, 1);
  assertError(
    await override(ids['admin-dispute']),
    409,
    'transition_not_allowed',
  );
  assertRawBody(
    readState(ids['admin-dispute']),
    heldState,
    'Existing admin dispute keeps its earning held',
  );

  await navigate(ids.stale);
  await open.click();
  await textbox.fill(reason);
  assertReceipt(await override(ids.stale), ids.stale);
  await confirm.click();
  await dialog
    .getByRole('alert')
    .getByText('The booking is no longer eligible.', { exact: false })
    .waitFor();
  await capture('conflict');

  await navigate(ids.browser);
  await open.click();
  assert.equal(await confirm.isDisabled(), true);
  await textbox.fill('   ');
  assert.equal(await confirm.isDisabled(), true);
  await dialog.getByText('A$36.03', { exact: true }).waitFor();
  await textbox.fill(reason);
  await capture('confirmation');
  const url = origin + bookingPath(ids.browser);
  const gate = Promise.withResolvers();
  await page.route(url, async (route) => {
    if (route.request().method() === 'POST') await gate.promise;
    await route.continue();
  });
  await confirm.click();
  try {
    const pending = dialog.getByRole('button', {
      name: 'Confirming…',
      exact: true,
    });
    await pending.waitFor();
    assert.equal(await pending.isDisabled(), true);
    await capture('pending');
  } finally {
    gate.resolve();
  }
  const timeline = page.getByRole('table', {
    name: 'Status history',
    exact: true,
  });
  await timeline.getByText(reason, { exact: true }).waitFor();
  await timeline.getByText('Admin', { exact: true }).waitFor();
  await timeline.getByText(admin.id, { exact: true }).waitFor();
  assert.equal(await open.count(), 0);
  assertCompleted(ids.browser, 'completed_by_barber', adminAttribution);
  await capture('completed');
  console.log(
    'Admin booking override passed: full transition matrix, typed denials and rollback, deadline and proof, both worker races, one attributed earning release, and live browser confirmation.',
  );
  return ids.stale;
}
