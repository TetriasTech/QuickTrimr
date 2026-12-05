import assert from 'node:assert/strict';
import test from 'node:test';

import { summarizeConnectRequirements } from '../connect-requirements.ts';

test('combines current Stripe requirements into ordered, deduplicated categories', () => {
  const entry = (description, awaiting_action_from, status) => ({
    description,
    awaiting_action_from,
    minimum_deadline: { status },
    reference: { inquiry: 'synthetic-obscure-inquiry-token' },
    errors: [{ description: 'synthetic private provider detail' }],
  });
  assert.deepEqual(
    summarizeConnectRequirements(
      [
        entry('individual.verification.document', 'user', 'past_due'),
        entry('external_account', 'user', 'currently_due'),
        entry('business_profile.url', 'stripe', 'currently_due'),
        entry('unknown_secret_like_path', 'stripe', 'currently_due'),
        entry('terms_of_service', 'user', 'eventually_due'),
      ],
      {
        currently_due: ['external_account', 'tos_acceptance.date'],
        pending_verification: ['business_profile.url'],
      },
    ),
    {
      actionDue: ['identity', 'payout_setup', 'terms'],
      underReview: ['business', 'other'],
    },
  );
});

test('summaries distinguish a clean sync from a pending review without a recognised requirement', () => {
  assert.deepEqual(summarizeConnectRequirements([]), {
    actionDue: [],
    underReview: [],
  });
  assert.deepEqual(
    summarizeConnectRequirements([], {
      disabled_reason: 'requirements.pending_verification',
    }),
    { actionDue: [], underReview: ['other'] },
  );
});
