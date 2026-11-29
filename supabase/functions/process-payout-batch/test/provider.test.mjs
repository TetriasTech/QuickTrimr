import assert from 'node:assert/strict';
import test from 'node:test';

import { createConnectStatusProvider } from '../../_shared/stripe/connect-status.ts';
import { createPayoutProvider } from '../provider.ts';

test('a standard AUD payout needs a usable default bank even while Connect payouts are enabled', async (t) => {
  const key = 'sk_test_PayoutProviderFixture';
  const platformId = 'acct_SyntheticPlatform';
  const accountId = 'acct_SyntheticBarber';
  const active = { status: 'active' };
  const bank = {
    object: 'bank_account',
    currency: 'aud',
    default_for_currency: true,
    available_payout_methods: ['standard'],
    status: 'errored',
  };
  t.mock.method(globalThis, 'fetch', async (target) => {
    const url = new URL(target);
    assert.equal(url.origin, 'https://api.stripe.com');
    switch (url.pathname) {
      case '/v1/account':
        return Response.json({ id: platformId });
      case '/v1/accounts/' + accountId:
        return Response.json({
          id: accountId,
          charges_enabled: true,
          payouts_enabled: true,
          details_submitted: true,
          external_accounts: {
            data: [
              bank,
              { ...bank, status: 'new', default_for_currency: false },
            ],
          },
        });
      case '/v2/core/accounts/' + accountId:
        return Response.json({
          id: accountId,
          livemode: false,
          configuration: {
            merchant: {
              capabilities: {
                card_payments: active,
                stripe_balance: { payouts: active },
              },
            },
            recipient: {
              capabilities: {
                stripe_balance: { stripe_transfers: active, payouts: active },
              },
            },
          },
        });
      case '/v1/balance_settings':
        return Response.json({
          payments: { payouts: { schedule: { interval: 'manual' } } },
        });
      default:
        assert.fail('Unexpected Stripe request');
    }
  });
  const connected = createConnectStatusProvider(key, platformId);
  const payout = createPayoutProvider(key, platformId);
  const job = { accountId, itemId: 'synthetic-item', amountCents: 1 };

  assert.equal((await connected.read(accountId, true)).payoutsEnabled, true);
  assert.equal(await payout.eligible(job), false);

  bank.status = 'new';
  bank.available_payout_methods = ['instant'];
  assert.equal(await payout.eligible(job), false);

  bank.available_payout_methods = ['standard'];
  assert.equal(await payout.eligible(job), true);
});
