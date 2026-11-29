import assert from 'node:assert/strict';
import test from 'node:test';

import { nextPayoutStep } from '../src/index.ts';

const unknown = {
  transferId: null,
  payoutId: null,
  returnedAt: null,
  noEffect: false,
};
const transfer = { ...unknown, transferId: 'tr_fixture' };
const bank = { ...unknown, payoutId: 'po_fixture' };

test('an uncertain provider attempt is reconciled before any new money operation', () => {
  assert.deepEqual(nextPayoutStep([transfer, unknown]), {
    kind: 'reconcile',
    attempt: unknown,
  });
});

test('an existing bank payout is checked until its failed or cancelled funds return', () => {
  assert.deepEqual(nextPayoutStep([transfer, bank]), {
    kind: 'reconcile',
    attempt: bank,
  });
  assert.deepEqual(
    nextPayoutStep([transfer, { ...bank, returnedAt: '2026-11-30' }]),
    {
      kind: 'create',
      operation: 'bank_payout',
    },
  );
});

test('confirmed no-effect errors release the reservation without losing prior funding', () => {
  const rejection = { ...unknown, noEffect: true };
  assert.deepEqual(nextPayoutStep([rejection]), {
    kind: 'create',
    operation: 'transfer',
  });
  assert.deepEqual(nextPayoutStep([transfer, rejection]), {
    kind: 'create',
    operation: 'bank_payout',
  });
});
