import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CLIENT_DISPUTE_REASONS,
  clientDisputeDescriptionLength,
} from '@quicktrimr/shared';

import {
  clientDisputeFormSchema,
  clientDisputeReceiptSchema,
} from '../src/index.ts';

test('mobile dispute form accepts only the approved reasons and the inclusive trimmed description range', () => {
  for (const reasonCategory of CLIENT_DISPUTE_REASONS) {
    assert.deepEqual(
      clientDisputeFormSchema.parse({ reasonCategory, description: ' a ' }),
      {
        reasonCategory,
        description: 'a',
      },
    );
  }
  const reasonCategory = CLIENT_DISPUTE_REASONS[0];
  const maximum = clientDisputeDescriptionLength.max;
  const atLimit = 'é'.repeat(maximum - 1) + '🙂';
  assert.equal(
    clientDisputeFormSchema.safeParse({
      reasonCategory,
      description: ' ' + atLimit + ' ',
    }).success,
    true,
  );
  for (const description of ['', '  \t\n ', atLimit + 'x']) {
    assert.equal(
      clientDisputeFormSchema.safeParse({ reasonCategory, description })
        .success,
      false,
    );
  }
  assert.equal(
    clientDisputeFormSchema.safeParse({
      reasonCategory: 'unreviewed',
      description: 'Example',
    }).success,
    false,
  );
});

test('the owned dispute receipt contains only a valid reference and a server status', () => {
  const receipt = {
    id: '981e50b7-1554-4c3a-8d8a-0635a5c8ffca',
    status: 'under_review',
  };
  assert.deepEqual(clientDisputeReceiptSchema.parse(receipt), receipt);
  assert.equal(
    clientDisputeReceiptSchema.safeParse({ ...receipt, status: 'unknown' })
      .success,
    false,
  );
  assert.equal(
    clientDisputeReceiptSchema.safeParse({ ...receipt, description: 'private' })
      .success,
    false,
  );
});
