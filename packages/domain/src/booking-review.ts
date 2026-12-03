import { BOOKING_STATUS_VALUE, DISPUTE_STATUS_VALUE } from '@quicktrimr/shared';

import { requestDeadlineReached } from './request-deadline.ts';

import type { BookingStatus, DisputeStatus } from '@quicktrimr/shared';

const dayInMicroseconds = 24 * 60 * 60 * 1_000_000;
// Server-written reasons for the two explicit and two automatic completion paths.
const completionReasons = new Set([
  'RULE-COMPLETE-06',
  'RULE-COMPLETE-03',
  'RULE-COMPLETE-02',
  'RULE-COMPLETE-04',
]);

export type BookingReviewFacts = {
  bookingStatus: BookingStatus;
  fullyRefunded: boolean;
  disputeStatus: DisputeStatus | null;
  resolvedAt: number | null;
  completionReason: string | null;
  completedAt: number | null;
};

/** RULE-REVIEW-06. Instants from the database are Unix microseconds. */
export function bookingReviewEligibility(
  facts: BookingReviewFacts,
  windowDays: number,
  serverNow: number,
): {
  deadline: number | null;
  conflict: 'booking_not_reviewable' | 'review_window_closed' | null;
} {
  const { bookingStatus, disputeStatus, completionReason } = facts;
  if (
    facts.fullyRefunded ||
    disputeStatus === DISPUTE_STATUS_VALUE.OPEN ||
    disputeStatus === DISPUTE_STATUS_VALUE.UNDER_REVIEW
  ) {
    return { deadline: null, conflict: 'booking_not_reviewable' };
  }

  let start: number | null = null;
  if (
    bookingStatus === BOOKING_STATUS_VALUE.COMPLETED &&
    disputeStatus === null &&
    completionReasons.has(completionReason ?? '')
  ) {
    start = facts.completedAt;
  } else if (
    bookingStatus === BOOKING_STATUS_VALUE.ADMIN_RESOLVED &&
    (disputeStatus === DISPUTE_STATUS_VALUE.RESOLVED_BARBER_PAID ||
      disputeStatus === DISPUTE_STATUS_VALUE.RESOLVED_PARTIAL_REFUND)
  ) {
    start = facts.resolvedAt;
  }
  if (start === null || start > serverNow) {
    return { deadline: null, conflict: 'booking_not_reviewable' };
  }

  const deadline = start + windowDays * dayInMicroseconds;
  return {
    deadline,
    conflict: requestDeadlineReached(deadline, serverNow)
      ? 'review_window_closed'
      : null,
  };
}
