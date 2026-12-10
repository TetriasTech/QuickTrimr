import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import {
  adminBarberReliabilityContextSchema,
  barberReliabilityNoticeSchema,
} from '../../packages/validation/src/contracts/admin-barber-reliability.ts';

import { assertRawBody } from './api-test-helpers.mjs';

const mutation = 'admin-update-reliability-state';
const alias = 'admin-update-barber-status';

export async function assertReliabilityContextDenied(rpc, token, id) {
  const result = await rpc('admin_barber_reliability_context', token, {
    p_barber_id: id,
  });
  assert.ok([401, 403].includes(result.status));
  assertRawBody(
    Object.keys(result.body).sort(),
    ['code', 'details', 'hint', 'message'],
    'Safe context denial',
  );
  assert.equal(result.body.details ?? null, null);
}

export async function assertReliabilityMutationDenied(edge, token, id) {
  for (const route of [mutation, alias]) {
    const response = await edge(route, token, {
      barberId: id,
      toLevel: 'suspended',
      reason: 'QA',
    });
    assert.equal(response.status, 403);
    assertRawBody(response.body, { error: 'forbidden' }, route);
  }
}

export async function verifyAdminReliability({
  page,
  rpc,
  edge,
  token,
  localSql,
  client,
  barber,
  admin,
  barberToken,
  otherBarber,
  otherToken,
  clientToken,
  request,
}) {
  const marker = 'qa-reliability-' + randomUUID();
  const fixture = await readFile(
    new URL('./fixtures/admin-barbers.sql', import.meta.url),
    'utf8',
  );
  const { history } = JSON.parse(
    localSql(fixture, [
      '-v',
      'client=' + client.id,
      '-v',
      'barber=' + barber.id,
      '-v',
      'marker=' + marker,
    ]),
  );
  localSql(
    `
    insert into public.barber_profiles(id) values (:'other');
    with requested as (
      insert into public.booking_requests(client_id,barber_id,booking_type,status)
      values (:'client',:'barber','available_now','accepted') returning id
    )
    insert into public.bookings(request_id,client_id,barber_id,booking_type,status,service_price_cents,
      commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents,created_at)
    select id,:'client',:'barber','available_now','disputed',4500,20,4500,900,3600,
      now() from requested;
    with old as (
      insert into public.booking_requests(client_id,barber_id,booking_type,status)
      values (:'client',:'barber','available_now','accepted') returning id
    )
    insert into public.bookings(request_id,client_id,barber_id,booking_type,status,service_price_cents,
      commission_pct_snapshot,gross_cents,commission_cents,barber_net_cents,created_at)
    select id,:'client',:'barber','available_now','completed',4500,20,4500,900,3600,
      now()-((private.reliability_config()->>'windowDays')::int+1)*interval '24 hours' from old;
  `,
    [
      '-v',
      'client=' + client.id,
      '-v',
      'barber=' + barber.id,
      '-v',
      'other=' + otherBarber.id,
    ],
  );

  const context = async (id = barber.id, event = null) => {
    const response = await rpc('admin_barber_reliability_context', token, {
      p_barber_id: id,
      p_corrected_event_id: event,
    });
    assert.equal(response.status, 200, response.body?.message);
    return adminBarberReliabilityContextSchema.parse(response.body);
  };
  const notice = async (caller = barberToken) => {
    const response = await rpc('read_my_barber_reliability_notice', caller, {});
    assert.equal(response.status, 200, response.body?.message);
    return barberReliabilityNoticeSchema.parse(response.body);
  };
  const change = (level, input = {}, route = mutation) =>
    edge(route, token, {
      barberId: barber.id,
      toLevel: level,
      reason: 'Synthetic admin reason',
      ...input,
    });
  const snapshot = () =>
    localSql(
      `
    select jsonb_build_object(
      'bookings', (select jsonb_agg(to_jsonb(b) order by b.id) from public.bookings b where b.barber_id=:'barber'),
      'earnings', (select jsonb_agg(to_jsonb(e) order by e.id) from public.barber_earnings e where e.barber_id=:'barber'));
  `,
      ['-v', 'barber=' + barber.id],
    );
  const unaffected = snapshot();
  const counts = () =>
    localSql(
      "select count(*) from private.barber_reliability_notices where barber_id=:'barber';",
      ['-v', 'barber=' + barber.id],
    );
  const home = 'http://127.0.0.1:3102/barbers/' + barber.id;
  const route = home + '?section=reliability';

  const evidence = resolve('docs/qa/evidence/P5-T13');
  await mkdir(evidence, { recursive: true });
  const screenshot = (name) =>
    page.locator('main').screenshot({ path: resolve(evidence, name + '.png') });
  const open = async (button, title) => {
    await page.getByRole('button', { name: button, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: title + '?', exact: true });
    await dialog.waitFor();
    return dialog;
  };
  const submit = async (dialog, name, reason) => {
    await dialog.getByLabel('Reason (required)').fill(reason);
    await dialog.getByRole('button', { name, exact: true }).click();
    await page.getByText('Reliability updated.', { exact: true }).waitFor();
  };
  try {
    const initial = await context();
    assert.equal(initial.acceptedAvailableNow, 1);
    assert.equal(initial.acceptedScheduled, 4);
    assert.equal(initial.level, 'restricted');
    assert.equal(initial.automaticLevel, 'restricted');
    assert.equal(initial.suspensionReview, true);
    assert.equal((await context(otherBarber.id)).suspensionReview, false);
    assert.equal(
      (await change('suspended', { barberId: otherBarber.id })).status,
      409,
    );
    assert.equal((await change('restricted', { reason: '  ' })).status, 422);
    assert.equal(await notice(), null);
    assert.equal(await notice(otherToken), null);
    for (const caller of [clientToken, token, undefined]) {
      const result = await rpc('read_my_barber_reliability_notice', caller, {});
      assert.ok([401, 403].includes(result.status));
      assert.equal(result.body.details ?? null, null);
    }
    for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
      const profile = method === 'GET' ? 'accept-profile' : 'content-profile';
      const result = await request(
        '/rest/v1/barber_reliability_notices',
        barberToken,
        {
          method,
          headers: { [profile]: 'private' },
          ...(method === 'POST' || method === 'PATCH' ? { body: '{}' } : {}),
        },
      );
      assert.ok([403, 404, 406].includes(result.status), method);
    }
    console.log(
      'PASS Approved rolling booking volume, suspension eligibility, reason enforcement and private notice access',
    );

    await page.goto(home);
    await page
      .getByRole('link', { name: 'Manage reliability', exact: true })
      .click();
    await page
      .getByRole('heading', { name: 'Reliability actions', exact: true })
      .waitFor();
    await page.getByText('5 accepted bookings', { exact: false }).waitFor();
    await page
      .getByRole('table', { name: 'Reliability events', exact: true })
      .waitFor();
    await screenshot('review-context');

    let dialog = await open('Review suspension', 'Approve suspension');
    assert.equal(
      await dialog
        .getByRole('button', { name: 'Approve suspension', exact: true })
        .isDisabled(),
      true,
    );
    await screenshot('suspension-preview');
    await submit(
      dialog,
      'Approve suspension',
      '  Synthetic suspension review  ',
    );
    await page
      .getByRole('button', { name: 'Review reinstatement', exact: true })
      .waitFor();
    assert.equal((await context()).level, 'suspended');
    const suspension = await notice();
    assert.equal(suspension.level, 'suspended');
    assert.equal(suspension.previousLevel, 'restricted');
    assert.equal(await counts(), '1');
    assert.equal(await notice(otherToken), null);
    assert.equal(
      localSql(
        `select level from private.reliability_at(:'barber',now()+make_interval(days=>:'days'::int+1));`,
        ['-v', 'barber=' + barber.id, '-v', 'days=' + initial.windowDays],
      ),
      'suspended',
    );
    assert.equal(snapshot(), unaffected);
    const stored = JSON.parse(
      localSql(
        `
      select jsonb_build_object('actor',actor_id,'reason',reason,'before',previous_value->>'level','after',new_value->>'level')
      from public.audit_logs where action='reliability.admin_adjusted' and metadata->>'eventId'=:'event';
    `,
        ['-v', 'event=' + suspension.eventId],
      ),
    );
    assertRawBody(
      stored,
      {
        actor: admin.id,
        reason: 'Synthetic suspension review',
        before: 'restricted',
        after: 'suspended',
      },
      'Audit actor, reason and levels',
    );

    await page
      .getByLabel('Reliability level', { exact: true })
      .selectOption('good_standing');
    dialog = await open('Review reinstatement', 'Reinstate barber');
    await submit(
      dialog,
      'Reinstate barber',
      'Synthetic reinstatement decision',
    );
    await page
      .getByRole('button', { name: 'Review level change', exact: true })
      .waitFor();
    const restored = await notice();
    assert.equal(restored.level, 'good_standing');
    assert.equal(restored.previousLevel, 'suspended');
    assert.equal(restored.cooldownUntil, restored.previousCooldownUntil);
    assert.equal(await counts(), '2');
    assert.equal((await change('good_standing', {}, alias)).status, 200);
    assert.equal(
      (await notice()).eventId,
      restored.eventId,
      'No new notice if effective standing and cooldown are unchanged',
    );

    await page
      .getByLabel('Reliability level', { exact: true })
      .selectOption('watch');
    dialog = await open('Review level change', 'Set level');
    await submit(dialog, 'Set level', 'Synthetic manual level');
    assert.equal((await notice()).level, 'watch');
    await page.goto(route);
    await page
      .getByRole('link', { name: 'Select offence for correction', exact: true })
      .first()
      .click();
    dialog = await open('Review correction', 'Correct offence');
    await screenshot('correction-preview');
    await submit(dialog, 'Correct offence', 'Synthetic corrected cancellation');
    assert.equal((await context()).level, 'restricted');
    assert.equal((await context()).suspensionReview, false);
    await page
      .getByText('This event cannot be corrected.', { exact: false })
      .waitFor();

    const otherEvent = history.at(-1);
    const proposed = await context(barber.id, otherEvent);
    assert.ok(proposed.correction?.eligible);
    const parallel = await Promise.all(
      Array.from({ length: 3 }, () =>
        change(proposed.correction.level, { correctedEventId: otherEvent }),
      ),
    );
    assert.deepEqual(parallel.map((r) => r.status).sort(), [200, 422, 422]);
    assert.equal(
      (await context(barber.id, otherEvent)).correction.eligible,
      false,
    );
    assert.equal(
      localSql(
        `select count(*) from public.barber_reliability_events
      where id=:'event' or corrected_event_id=:'event';`,
        ['-v', 'event=' + otherEvent],
      ),
      '2',
    );
    await assert.rejects(async () =>
      localSql(
        "update public.barber_reliability_events set reason='changed' where id=:'event';",
        ['-v', 'event=' + otherEvent],
      ),
    );
    await assert.rejects(async () =>
      localSql(
        "delete from public.barber_reliability_events where id=:'event';",
        ['-v', 'event=' + otherEvent],
      ),
    );
    assert.equal(snapshot(), unaffected);
    await page.goto(route);
    await page
      .getByText('Admin action', { exact: true })
      .count()
      .then(async (count) => {
        if (count === 0)
          await page
            .getByRole('link', { name: 'Next page', exact: true })
            .click();
      });
    await page.getByText('Admin action', { exact: true }).first().waitFor();
    await screenshot('audited-history');
    console.log(
      'PASS Dashboard suspension, human reinstatement, override and correction; reasoned append-only audit; historical suspension and financial snapshots preserved',
    );
    console.log(
      'PASS Simultaneous correction attempts append one event; private notices track effective level or active cooldown changes only',
    );
  } finally {
    localSql(
      `update public.barber_profiles set public_area_id=null where id=:'barber';
      update public.available_now_sessions set status='manually_disabled', public_area_id=null where barber_id=:'barber';
      delete from public.public_areas where id=:'marker';`,
      ['-v', 'barber=' + barber.id, '-v', 'marker=' + marker],
    );
  }
}
