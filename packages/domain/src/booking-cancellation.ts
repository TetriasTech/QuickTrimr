import { BOOKING_TYPE_VALUE, USER_ROLE_VALUE } from '@quicktrimr/shared';

import {
  cancellationRefundCents,
  earningAllocation,
} from './earning-allocation.ts';

import type { BookingType } from '@quicktrimr/shared';

type CancellationQuoteInput = {
  actor: 'client' | 'barber';
  bookingType: BookingType;
  evaluatedAtMs: number;
  scheduledAtMs: number | null;
  lateCancellationHours: number;
  refundPct: number;
  capturedCents: number;
};

type CapturedCancellation = CancellationQuoteInput & {
  originalCommissionCents: number;
  retainedProcessingFeeCents: number | null;
};

export function bookingCancellationQuote(input: CancellationQuoteInput) {
  const earlyScheduled =
    input.bookingType === BOOKING_TYPE_VALUE.SCHEDULED &&
    input.scheduledAtMs !== null &&
    input.scheduledAtMs - input.evaluatedAtMs >
      input.lateCancellationHours * 3_600_000;
  const client = input.actor === USER_ROLE_VALUE.CLIENT;
  const ruleApplied = earlyScheduled
    ? 'RULE-CANCEL-02'
    : client
      ? 'RULE-CANCEL-03'
      : 'RULE-CANCEL-04';
  const refundCents =
    ruleApplied === 'RULE-CANCEL-03'
      ? cancellationRefundCents(input.capturedCents, input.refundPct)
      : input.capturedCents;
  return {
    ruleApplied,
    refundCents,
    capturedCents: input.capturedCents,
    barberInconvenienceCents: input.capturedCents - refundCents,
  } as const;
}

export function bookingCancellationAllocation(input: CapturedCancellation) {
  const quote = bookingCancellationQuote(input);
  const allocation = earningAllocation({
    grossCents: input.capturedCents,
    originalCommissionCents: input.originalCommissionCents,
    refundedCents: quote.refundCents,
    retainedProcessingFeeCents: input.retainedProcessingFeeCents,
    cancellation: true,
  });
  return {
    ...quote,
    platformRetainedCents: allocation.commissionCents,
    platformAfterProcessingCents: allocation.platformAfterProcessingCents,
  } as const;
}
