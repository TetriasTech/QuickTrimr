import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { formatAudCents as money } from '../../packages/ui/src/presentation/money.ts';
import { apiJson } from '../db/api-test-helpers.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';

const adminRoot = resolve(import.meta.dirname, '../../apps/admin');
const fromAdmin = createRequire(resolve(adminRoot, 'package.json'));
const { chromium } = fromAdmin('@playwright/test');
const next = fromAdmin.resolve('next/dist/bin/next');
const origin = 'http://127.0.0.1:3116';
export async function verifyAdminResolutionDashboard({
  stack,
  users,
  tokens,
  chargeFixture,
  observation,
  state,
  sql,
  rpc,
  resolveDispute,
  provider,
  stripe,
  waitProvider,
  artifacts,
}) {
  assert.ok(artifacts, 'Provide a temporary evidence directory.');
  mkdirSync(artifacts, { recursive: true, mode: 0o700 });
  const env = {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_SUPABASE_URL: stack.API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: stack.ANON_KEY,
  };
  const credentials = {
    email: `dashboard-${randomUUID()}@example.invalid`,
    password: randomUUID() + randomUUID(),
  };
  assert.equal(
    (
      await apiJson(
        stack,
        '/auth/v1/admin/users/' + users.admin,
        stack.SERVICE_ROLE_KEY,
        {
          method: 'PUT',
          body: JSON.stringify({ ...credentials, email_confirm: true }),
        },
      )
    ).status,
    200,
  );
  const login = await apiJson(
    stack,
    '/auth/v1/token?grant_type=password',
    null,
    { method: 'POST', body: JSON.stringify(credentials) },
  );
  assert.equal(login.status, 200);
  const admin = login.body.access_token;
  assert.equal(
    (await rpc('admin_dashboard_session', admin, { p_operation: 'open' }))
      .status,
    200,
  );
  const [
    partial,
    full,
    paid,
    operational,
    pending,
    failed,
    cancelled,
    unfundedFee,
  ] = await Promise.all([
    chargeFixture(),
    chargeFixture(),
    chargeFixture(),
    chargeFixture(),
    chargeFixture('disputed', 'pm_card_pendingRefund'),
    chargeFixture('disputed', 'pm_card_refundFail'),
    chargeFixture('cancelled', 'pm_card_visa', true),
    chargeFixture(),
  ]);
  const intent = (book, reason) => ({
    disputeId: book.disputeId,
    outcome: 'resolved_partial_refund',
    reviewedRefundedCents: 0,
    refundCents: 2001,
    reason,
  });
  const failureIntent = intent(failed, 'Synthetic approved failure test.');
  const authorized = await rpc('authorize_admin_financial_operation', admin, {
    p_intent: failureIntent,
  });
  assert.equal(authorized.status, 200);
  const failureRefund = await provider(() =>
    stripe.refunds.create(
      {
        charge: failed.charge,
        amount: 2001,
        metadata: {
          quicktrimr_admin_operation_id: authorized.body.operationId,
        },
      },
      {
        idempotencyKey:
          'quicktrimr:admin-refund:' + authorized.body.operationId,
      },
    ),
  );
  // The Stripe test refund transitions from success to failure before QuickTrimr
  // processes the approved operation. The first durable outcome must be failure.
  sql(`update private.admin_financial_operations set due_at='infinity' where id=${q(authorized.body.operationId)};
    update public.payments set processing_fee_cents=null, stripe_balance_transaction_id=null
      where id=${q(unfundedFee.paymentId)};`);

  for (const token of [
    tokens.clientA,
    tokens.barberA,
    undefined,
    stack.SERVICE_ROLE_KEY,
  ]) {
    const response = await rpc('admin_dispute_resolution_context', token, {
      p_dispute_id: failed.disputeId,
      p_include_pending_request: true,
    });
    const cancellation = await rpc('admin_booking_cancellation_impact', token, {
      p_booking_id: cancelled.bookingId,
    });
    assert.ok([401, 403].includes(response.status));
    assert.ok([401, 403].includes(cancellation.status));
    assert.doesNotMatch(
      JSON.stringify(response.body),
      /Synthetic approved failure|pendingRequest|receipt/,
    );
    assert.doesNotMatch(
      JSON.stringify(cancellation.body),
      /stripeFeeCents|refundCents/,
    );
    const rejected = await resolveDispute(
      intent(full, 'Synthetic role denial.'),
      token ?? '',
    );
    assert.ok([401, 403].includes(rejected.status));
  }
  const privateByDefault = await rpc(
    'admin_dispute_resolution_context',
    admin,
    { p_dispute_id: failed.disputeId },
  );
  assert.equal(privateByDefault.status, 200);
  assert.equal(privateByDefault.body.pendingRequest, null);
  assert.equal(privateByDefault.body.operation.canCheck, true);
  console.log(
    'PASS Direct API denies customer, barber, anonymous and service calls; normal financial read omits the saved approval reason',
  );

  execFileSync(process.execPath, [next, 'build', '--webpack'], {
    cwd: adminRoot,
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const server = spawn(
    process.execPath,
    [next, 'start', '--hostname', '127.0.0.1', '--port', '3116'],
    {
      cwd: adminRoot,
      env,
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const exited = once(server, 'exit');
  let browser;
  try {
    let ready = false;
    for (
      let attempt = 0;
      attempt < 40 && server.exitCode === null && !ready;
      attempt++
    ) {
      ready = await fetch(origin + '/login', {
        signal: AbortSignal.timeout(2000),
      }).then(
        (response) => response.ok,
        () => false,
      );
      if (!ready) await delay(200);
    }
    assert.ok(ready);
    browser = await chromium.launch();
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });
    await page.goto(origin + '/login');
    await page.getByLabel('Email').fill(credentials.email);
    await page.getByLabel('Password').fill(credentials.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.waitForURL(origin + '/');
    const visit = (fixture) =>
      page.goto(origin + '/disputes/' + fixture.disputeId);
    const screenshot = (name, target = page.locator('main')) =>
      target.screenshot({ path: resolve(artifacts, name + '.png') });
    const section = (name) =>
      page
        .locator('main section')
        .filter({ has: page.getByRole('heading', { name, exact: true }) });
    const button = (name) => page.getByRole('button', { name, exact: true });
    const select = (value) =>
      page.getByLabel('Outcome', { exact: true }).selectOption(value);

    await visit(unfundedFee);
    await page
      .getByText('The Stripe processing fee is awaiting verification.', {
        exact: false,
      })
      .waitFor();
    assert.equal(await button('Review resolution').count(), 0);
    assert.equal((await observation(unfundedFee)).data.length, 0);
    await screenshot('fee-unavailable');
    console.log(
      'PASS An unverified fee blocks confirmation and the UI offers a refresh',
    );

    async function confirm(
      book,
      outcome,
      {
        refund = 0,
        financialOutcome = outcome,
        captureDialog = false,
        nextStatus = 'applied',
      } = {},
    ) {
      await visit(book);
      await select(outcome);
      if (outcome === 'resolved_operational')
        await page
          .getByLabel('Financial outcome', { exact: true })
          .selectOption(financialOutcome);
      if (financialOutcome === 'resolved_partial_refund') {
        const input = page.getByLabel('Partial refund (AUD)', { exact: true });
        await input.fill('45.03');
        assert.equal(await button('Review resolution').isDisabled(), true);
        await input.fill('0.00');
        assert.equal(await button('Review resolution').isDisabled(), true);
        await input.fill('19.999');
        assert.equal(await button('Review resolution').isDisabled(), true);
        await input.fill((refund / 100).toFixed(2));
      }
      await button('Review resolution').click();
      const dialog = page.getByRole('dialog');
      const reason = dialog.getByLabel('Reason (required)');
      const submit = dialog.getByRole('button', {
        name: 'Confirm',
        exact: true,
      });
      assert.equal(await submit.isDisabled(), true);
      await reason.fill('   ');
      assert.equal(await submit.isDisabled(), true);
      await reason.fill('Synthetic dashboard verification.');
      const displayed = await dialog.getByRole('definition').allTextContents();
      assert.ok(displayed.length >= 5);
      if (captureDialog) await screenshot('confirmation', dialog);
      await submit.evaluate((element) => {
        element.click();
        element.click();
      });
      if (nextStatus === 'pending') {
        await page
          .getByText('Stripe is processing the approved settlement.')
          .waitFor();
        return displayed;
      }
      await page
        .getByRole('status')
        .filter({ hasText: 'applied' })
        .waitFor({ timeout: 20_000 });
      const applied = await section('Resolution')
        .getByRole('definition')
        .allTextContents();
      assert.deepEqual(applied, displayed);
      assert.ok(applied.includes(money(book.fee)));
      assert.equal((await observation(book)).data.length, refund > 0 ? 1 : 0);
      return applied;
    }

    await confirm(partial, 'resolved_partial_refund', {
      refund: 2001,
      captureDialog: true,
    });
    await screenshot('applied');
    await confirm(full, 'resolved_client_refund', { refund: 4503 });
    await confirm(paid, 'resolved_barber_paid');
    await confirm(operational, 'resolved_operational', {
      refund: 501,
      financialOutcome: 'resolved_partial_refund',
    });
    console.log(
      'PASS All four outcomes show exact preview and receipt amounts; reason and bounds enforced; two clicks created at most one Stripe refund each',
    );
    console.log(
      'Synthetic duplicate-check payment: https://dashboard.stripe.com/test/payments/' +
        partial.intent,
    );

    const stale = await resolveDispute(
      intent(partial, 'Synthetic stale dashboard approval.'),
      admin,
    );
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error, 'dispute_already_resolved');
    await visit(partial);
    await page.getByRole('status').filter({ hasText: 'applied' }).waitFor();
    assert.equal(await button('Review resolution').count(), 0);
    console.log(
      'PASS A resolved-case conflict exposes the existing receipt on refresh',
    );

    await page.goto(origin + '/bookings/' + cancelled.bookingId);
    const cancellation = section('Cancellation');
    await cancellation
      .getByRole('heading', { name: 'Cancellation financial breakdown' })
      .waitFor();
    const values = await cancellation.getByRole('definition').allTextContents();
    assert.ok(values.includes(money(3378)) && values.includes(money(1125)));
    assert.ok(
      values.includes(money(0)) && values.includes(money(-cancelled.fee)),
    );
    await screenshot('cancellation', cancellation);
    console.log(
      'PASS The booking detail displays the real cancellation allocation, zero commission and a negative net platform amount',
    );

    const preview = await confirm(pending, 'resolved_partial_refund', {
      refund: 2001,
      nextStatus: 'pending',
    });
    await page.reload();
    await page
      .getByText('Stripe is processing the approved settlement.')
      .waitFor();
    await screenshot('pending');
    const pendingRefund = (await observation(pending)).data[0];
    await Promise.all([
      waitProvider(pendingRefund.id, 'succeeded'),
      waitProvider(failureRefund.id, 'failed'),
    ]);
    sql(`update private.admin_financial_operations set due_at=now()
      where dispute_id in (${q(pending.disputeId)},${q(failed.disputeId)}) and state='pending';`);
    await button('Check result').click();
    await page.getByRole('status').filter({ hasText: 'applied' }).waitFor();
    assert.deepEqual(
      await section('Resolution').getByRole('definition').allTextContents(),
      preview,
    );
    assert.equal((await observation(pending)).data.length, 1);
    await visit(failed);
    await button('Check result').click();
    await page
      .getByRole('alert')
      .filter({ hasText: 'Nothing was changed' })
      .waitFor();
    await screenshot('failed');
    assert.equal(state(failed.bookingId).refunded, 0);
    assert.equal(state(failed.bookingId).dispute, 'open');
    assert.equal(state(failed.bookingId).history, 0);
    console.log(
      'PASS Pending approval survived reload and settled once; confirmed Stripe failure left the case open and amounts unchanged',
    );
  } finally {
    await browser?.close();
    if (server.exitCode === null) server.kill();
    await exited;
  }
}
