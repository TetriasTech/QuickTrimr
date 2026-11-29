import assert from 'node:assert/strict';
import test from 'node:test';

import { payoutHandler } from '../handler.ts';

const id = '11111111-1111-4111-8111-111111111111';
const lease = '22222222-2222-4222-8222-222222222222';
const attemptId = '33333333-3333-4333-8333-333333333333';
const accountId = 'acct_Fixture';
const job = { itemId: id, accountId, amountCents: 1 };
const attempt = {
  id: attemptId,
  operation: 'transfer',
  key: id + ':transfer:' + attemptId,
  createdAt: '2026-11-24T01:00:00.000Z',
  transferId: null,
  payoutId: null,
  returnedAt: null,
  noEffect: false,
};
const snapshot = {
  accountId,
  amountCents: 1,
  status: 'queued',
  eligible: true,
  accountEligible: true,
  attempts: [],
};
const fact = {
  id: 'tr_Fixture',
  accountId,
  amountCents: 1,
  status: 'funded',
  platformId: 'acct_Platform',
};
const silent = { error() {} };
function fixture({ state = snapshot, provider, status = 200 } = {}) {
  const calls = [];
  const answers = {
    claim_payout_work: { lease, items: [job], concurrency: 4 },
    payout_work_snapshot: state,
    reserve_payout_attempt: attempt,
    record_payout_provider_fact: null,
    defer_payout_work: null,
    finish_payout_work: null,
  };
  const auth = 'Bearer signed_fixture';
  const handler = payoutHandler({
    supabaseUrl: 'https://example.invalid',
    serviceRoleKey: 'unused_fixture',
    log: silent,
    provider: {
      eligible: async () => true,
      settled: async () => true,
      create: async () => fact,
      reconcile: async () => null,
      ...provider,
    },
    fetcher: async (url, options) => {
      const name = url.pathname.split('/').at(-1);
      const input = JSON.parse(options.body);
      calls.push({ name, input });
      assert.equal(options.headers.authorization, auth);
      if (!Object.hasOwn(answers, name)) throw new Error('Unexpected RPC');
      return Response.json(answers[name], { status });
    },
  });
  function sweep(body = {}, authorization = auth) {
    return handler(
      new Request('https://example.invalid/process-payout-batch/sweep', {
        method: 'POST',
        headers: authorization ? { authorization } : {},
        body: JSON.stringify(body),
      }),
    );
  }
  return { calls, sweep };
}

test('caller without a verified worker credential cannot authorize work', async () => {
  const probe = fixture({ status: 403 });
  assert.equal((await probe.sweep({}, '')).status, 401);
  assert.equal((await probe.sweep()).status, 403);
  assert.equal(probe.calls.length, 1);
});

test('a crafted amount or date only reaches the no-effect authorization probe', async () => {
  const probe = fixture();
  const response = await probe.sweep({ amount: 2, runAt: 'tomorrow' });
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), {
    error: 'validation_failed',
    fields: { _request: 'Unexpected fields.' },
  });
  assert.deepEqual(probe.calls, [
    { name: 'claim_payout_work', input: { p_batch_id: null, p_execute: null } },
  ]);
});

test('verify account and settled funds before reserve, then release the transaction before calling Stripe', async () => {
  const probe = fixture({
    provider: {
      eligible: async (item) => {
        assert.equal(item.accountId, accountId);
        assert.equal(probe.calls.at(-1).name, 'payout_work_snapshot');
        return true;
      },
      settled: async (_, operation) => {
        assert.equal(operation, 'transfer');
        return true;
      },
      create: async (item, saved) => {
        assert.deepEqual(item, job);
        assert.equal(saved.key, attempt.key);
        assert.equal(probe.calls.at(-1).name, 'reserve_payout_attempt');
        return fact;
      },
    },
  });
  assert.equal((await probe.sweep()).status, 200);
  assert.deepEqual(
    probe.calls.map(({ name }) => name),
    [
      'claim_payout_work',
      'payout_work_snapshot',
      'reserve_payout_attempt',
      'record_payout_provider_fact',
      'finish_payout_work',
    ],
  );
});

test('ambiguous attempt beyond Stripe key retention waits for a matching provider fact', async () => {
  const probe = fixture({
    state: { ...snapshot, attempts: [attempt] },
    provider: {
      reconcile: async (_, saved) => {
        assert.equal(saved.id, attemptId);
        assert.equal(saved.createdAt, attempt.createdAt);
        return null;
      },
      create: async () => assert.fail('Unknown outcome must not create'),
    },
  });
  assert.equal((await probe.sweep()).status, 200);
  assert.deepEqual(probe.calls[2], {
    name: 'defer_payout_work',
    input: {
      p_lease: lease,
      p_item: id,
      p_reason: 'provider_outcome_unknown',
      p_attempt: null,
    },
  });
  assert.equal(
    probe.calls.some(({ name }) => name === 'reserve_payout_attempt'),
    false,
  );
});

test('bank payout with no verified return reconciles without re-funding', async () => {
  const original = { ...attempt, transferId: 'tr_Fixture' };
  const failed = {
    ...attempt,
    id: lease,
    operation: 'bank_payout',
    payoutId: 'po_Fixture',
  };
  const probe = fixture({
    state: { ...snapshot, attempts: [original, failed] },
    provider: {
      reconcile: async (_, target) => {
        assert.equal(target.payoutId, failed.payoutId);
        return {
          ...fact,
          id: failed.payoutId,
          status: 'failed',
          returnedFunds: false,
        };
      },
      create: async () =>
        assert.fail('Unreconciled returned funds must not create'),
    },
  });
  assert.equal((await probe.sweep()).status, 200);
  assert.equal(probe.calls[2].name, 'record_payout_provider_fact');
  assert.equal(
    probe.calls.some(({ name }) => name === 'reserve_payout_attempt'),
    false,
  );
});

test('financial review and Connect restrictions never create an attempt', async () => {
  for (const [state, reason] of [
    [{ ...snapshot, eligible: false }, 'financial_review'],
    [{ ...snapshot, accountEligible: false }, 'account_action_required'],
  ]) {
    const probe = fixture({
      state,
      provider: {
        create: async () => assert.fail('Ineligible payout must not create'),
      },
    });
    assert.equal((await probe.sweep()).status, 200);
    assert.equal(probe.calls[2].input.p_reason, reason);
  }
});
