import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

import {
  invariantTarget,
  verifierDatabase,
} from '../db/backend-invariant-target.mjs';
import { sqlValue as q } from '../db/core-fixtures.mjs';

const requireAdmin = createRequire(
  new URL('../../apps/admin/package.json', import.meta.url),
);
const { expect, test } = requireAdmin('@playwright/test');
const { createServerClient } = requireAdmin('@supabase/ssr');

invariantTarget();
const fixtures = JSON.parse(
  readFileSync(process.env.QUICKTRIMR_ADMIN_SMOKE_FIXTURES, 'utf8'),
);
const {
  accounts,
  adminId,
  barberId,
  barberName,
  bookingId,
  customerName,
  disputeId,
  paymentId,
  reason,
} = fixtures;
const paths = [
  '/',
  '/bookings',
  '/bookings/' + bookingId,
  '/barbers',
  '/disputes',
  '/disputes/' + disputeId,
  '/payments',
  '/payments/' + paymentId,
];
const protectedValues = [
  'data-admin-shell',
  'Operations overview',
  'Booking directory',
  'Booking record',
  'Dispute queue',
  'Dispute record',
  'Barber directory',
  'Payment snapshot',
  'Totals for all matching records',
  'pi_AdminSmokeOnly',
  adminId,
  barberId,
  bookingId,
  disputeId,
  paymentId,
  barberName,
  customerName,
  reason,
];

async function login(page, account) {
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill(account.email);
  await page.getByLabel('Password', { exact: true }).fill(account.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

function fixtureProvider(cookies) {
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    { cookieOptions: { name: 'quicktrimr-admin-auth' }, cookies },
  );
}

async function marketplaceSession(context, origin, role) {
  const jar = new Map();
  const provider = fixtureProvider({
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: (values) =>
      values.forEach(({ name, value }) => jar.set(name, value)),
  });
  const { data, error } = await provider.auth.signInWithPassword(
    accounts[role],
  );
  expect(
    Boolean(!error && data.session),
    'Auth issued a real marketplace session',
  ).toBe(true);
  await context.addCookies(
    [...jar].map(([name, value]) => ({
      name,
      value,
      url: origin,
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    })),
  );
  return data.session.access_token;
}

function resolveDispute(request, token, reason) {
  return request.post(
    process.env.NEXT_PUBLIC_SUPABASE_URL +
      '/functions/v1/admin-resolve-dispute',
    {
      headers: {
        apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      data: {
        disputeId,
        outcome: 'resolved_partial_refund',
        refundCents: 2000,
        reviewedRefundedCents: 0,
        reason,
      },
    },
  );
}

for (const role of ['signed out', 'client', 'barber']) {
  test(`${role} cannot read operational data or settle a dispute`, async ({
    page,
    context,
    baseURL,
  }) => {
    const signedIn = role !== 'signed out';
    const token = signedIn
      ? await marketplaceSession(context, baseURL, role)
      : null;
    for (const path of paths) {
      for (const rsc of [false, true]) {
        const response = await context.request.get(
          path + (rsc ? '?_rsc' : ''),
          {
            maxRedirects: 0,
            headers: rsc ? { RSC: '1' } : {},
          },
        );
        expect(response.status(), path + (rsc ? ' RSC' : ' HTML')).toBe(
          signedIn ? 403 : 302,
        );
        expect(response.headers()['cache-control']).toContain('no-store');
        if (!signedIn)
          expect(new URL(response.headers().location, baseURL).pathname).toBe(
            '/login',
          );
        const body = await response.text();
        expect(
          protectedValues.every((value) => !body.includes(value)),
          'Raw denial body withheld all seeded operational values',
        ).toBe(true);
      }
    }
    const navigation = await page.goto('/bookings/' + bookingId);
    if (signedIn) {
      expect(navigation.status()).toBe(403);
      await expect(
        page.getByRole('heading', { name: 'Admin access required' }),
      ).toBeVisible();
    } else {
      await expect(page).toHaveURL('/login');
      await expect(
        page.getByRole('heading', { name: 'Admin sign in' }),
      ).toBeVisible();
    }

    const mutation = await resolveDispute(
      context.request,
      token,
      'Synthetic access-control check',
    );
    expect(mutation.status()).toBe(signedIn ? 403 : 401);
    expect(await mutation.json()).toEqual(
      signedIn
        ? { error: 'forbidden' }
        : { msg: "Error: Auth header is not 'Bearer {token}'" },
    );
  });
}

test('admin signs in, opens seeded records and confirms one reasoned dispute settlement', async ({
  page,
  context,
}) => {
  const { sql } = verifierDatabase();
  const state = () =>
    JSON.parse(
      sql(`select jsonb_build_object(
    'dispute', d.status,
    'booking', b.status,
    'refunded', p.refunded_cents,
    'earning', e.status,
    'entitlement', e.barber_net_cents,
    'operations', (select count(*) from private.admin_financial_operations where dispute_id=d.id),
    'refunds', (select count(*) from private.stripe_refund_mappings where payment_id=p.id),
    'history', (select count(*) from public.booking_status_history where booking_id=b.id),
    'reason', (select op.reason from private.admin_financial_operations op where op.dispute_id=d.id)
  ) from public.disputes d join public.bookings b on b.id=d.booking_id
    join public.payments p on p.booking_id=b.id
    join public.barber_earnings e on e.booking_id=b.id
    where d.id=${q(disputeId)}`),
    );

  const nav = page.getByRole('navigation', { name: 'Admin navigation' });
  const table = (name) => page.getByRole('table', { name, exact: true });
  const heading = (name) => page.getByRole('heading', { name, exact: true });
  await test.step('sign in and inspect seeded lists and details', async () => {
    await login(page, accounts.admin);
    await expect(page).toHaveURL('/');
    await expect(heading('Operations overview')).toBeVisible();
    await expect(page.getByText('Account: ' + adminId)).toBeVisible();

    await nav.getByRole('link', { name: 'Barbers', exact: true }).click();
    await expect(
      table('Barber directory').getByRole('link', { name: barberName }),
    ).toBeVisible();
    await nav.getByRole('link', { name: 'Payments', exact: true }).click();
    await expect(
      table('Payments').getByRole('link', { name: 'Payment detail' }).first(),
    ).toBeVisible();

    await nav.getByRole('link', { name: 'Bookings', exact: true }).click();
    const bookings = table('Booking directory');
    await expect(bookings).toBeVisible();
    await page.getByLabel('Booking or request reference').fill(bookingId);
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await bookings.getByRole('link', { name: bookingId }).click();
    await expect(heading('Booking record')).toBeVisible();

    await nav.getByRole('link', { name: 'Disputes', exact: true }).click();
    await table('Dispute queue').getByRole('link', { name: disputeId }).click();
    await expect(heading('Dispute record')).toBeVisible();
    await expect(page.getByText(reason, { exact: true })).toBeVisible();
  });

  await test.step('require confirmation and a reason, then persist a single result', async () => {
    const before = state();
    expect(before).toMatchObject({
      dispute: 'open',
      booking: 'disputed',
      earning: 'pending',
      refunded: 0,
      operations: 0,
      refunds: 0,
    });
    const cookies = await context.cookies();
    const { data } = await fixtureProvider({
      getAll: () => cookies,
    }).auth.getSession();
    expect(
      Boolean(data.session),
      'Read the synthetic admin browser session',
    ).toBe(true);
    const noReason = await resolveDispute(
      context.request,
      data.session.access_token,
      '   ',
    );
    expect(noReason.status()).toBe(422);
    expect(await noReason.json()).toMatchObject({
      error: 'validation_failed',
      fields: { reason: expect.any(String) },
    });
    await page
      .getByLabel('Outcome', { exact: true })
      .selectOption('resolved_partial_refund');
    await page
      .getByLabel('Partial refund (AUD)', { exact: true })
      .fill('20.00');
    const review = page.getByRole('button', { name: 'Review resolution' });
    const dialog = page.getByRole('dialog', {
      name: 'Confirm dispute resolution',
    });
    const confirm = dialog.getByRole('button', {
      name: 'Confirm',
      exact: true,
    });
    const explanation = dialog.getByLabel('Reason (required)');
    const approval = 'Synthetic smoke-test settlement';

    await expect(review).toBeEnabled();
    expect(state()).toEqual(before);
    await review.click();
    await expect(dialog).toBeVisible();
    await expect(confirm).toBeDisabled();
    await explanation.fill('   ');
    await expect(confirm).toBeDisabled();
    await explanation.fill(approval);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(state()).toEqual(before);

    await review.click();
    await expect(explanation).toHaveValue('');
    await explanation.fill(approval);
    await confirm.click();
    await expect(
      page.getByRole('status').filter({ hasText: 'applied' }),
    ).toBeVisible();
    await page.reload();
    await expect(heading('Resolution')).toBeVisible();
    await expect(review).toHaveCount(0);
    expect(state()).toEqual({
      dispute: 'resolved_partial_refund',
      booking: 'admin_resolved',
      refunded: 2000,
      earning: 'available',
      entitlement: 2000,
      operations: 1,
      refunds: 1,
      history: before.history + 1,
      reason: approval,
    });
  });
});
