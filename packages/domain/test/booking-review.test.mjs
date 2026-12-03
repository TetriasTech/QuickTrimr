import assert from 'node:assert/strict';
import test from 'node:test';

import { bookingReviewEligibility } from '../src/index.ts';

const start = Date.parse('2026-11-28T12:00:00Z') * 1000 + 123;
const deadline = start + 14 * 24 * 60 * 60 * 1e6;
const base = {
  bookingStatus: 'completed',
  fullyRefunded: false,
  disputeStatus: null,
  resolvedAt: null,
  completedAt: start,
  completionReason: 'RULE-COMPLETE-06',
};

test('all four completion and both eligible resolution paths close at the exact microsecond', () => {
  const eligible = [
    ...['06', '03', '02', '04'].map((rule) => ({
      ...base,
      completionReason: 'RULE-COMPLETE-' + rule,
    })),
    ...['resolved_barber_paid', 'resolved_partial_refund'].map(
      (disputeStatus) => ({
        ...base,
        bookingStatus: 'admin_resolved',
        disputeStatus,
        resolvedAt: start,
        completedAt: start - 30 * 24 * 60 * 60 * 1e6,
      }),
    ),
  ];
  for (const facts of eligible) {
    assert.deepEqual(bookingReviewEligibility(facts, 14, deadline - 1), {
      deadline,
      conflict: null,
    });
    for (const now of [deadline, deadline + 1]) {
      assert.deepEqual(bookingReviewEligibility(facts, 14, now), {
        deadline,
        conflict: 'review_window_closed',
      });
    }
  }
  assert.equal(
    bookingReviewEligibility(base, 13, deadline - 1).conflict,
    'review_window_closed',
  );
});

test('denied outcomes have no deadline, including invalid server records', () => {
  const denied = [
    { disputeStatus: 'open' },
    { disputeStatus: 'under_review' },
    { bookingStatus: 'cancelled' },
    { bookingStatus: 'refunded' },
    { fullyRefunded: true },
    { bookingStatus: 'completed_by_barber' },
    { bookingStatus: 'completion_prompt_sent' },
    { bookingStatus: 'completed_by_client' },
    {
      bookingStatus: 'admin_resolved',
      disputeStatus: 'resolved_client_refund',
      resolvedAt: start,
    },
    {
      bookingStatus: 'admin_resolved',
      disputeStatus: 'resolved_operational',
      resolvedAt: start,
    },
    { bookingStatus: 'admin_resolved', disputeStatus: 'resolved_barber_paid' },
    {
      bookingStatus: 'admin_resolved',
      disputeStatus: 'resolved_partial_refund',
      resolvedAt: deadline,
    },
    {
      bookingStatus: 'admin_resolved',
      disputeStatus: 'cancelled',
      resolvedAt: start,
    },
    { completedAt: null },
    { completionReason: 'unrecognized' },
  ];
  for (const facts of denied) {
    assert.deepEqual(
      bookingReviewEligibility({ ...base, ...facts }, 14, deadline - 1),
      {
        deadline: null,
        conflict: 'booking_not_reviewable',
      },
    );
  }
});
