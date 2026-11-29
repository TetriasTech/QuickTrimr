import { BOOKING_TYPE_VALUE, USER_ROLE_VALUE } from '@quicktrimr/shared';

import {
  cancellationRefundCents,
  earningAllocation,
} from './earning-allocation.ts';

import type { BookingType } from '@quicktrimr/shared';

type CapturedCancellation = {
  actor: 'client' | 'barber';
  bookingType: BookingType;
  evaluatedAtMs: number;
  scheduledAtMs: number | null;
  lateCancellationHours: number;
  refundPct: number;
  capturedCents: number;
  originalCommissionCents: number;
  retainedProcessingFeeCents: number | null;
};

export function bookingCancellationAllocation(input: CapturedCancellation) {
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
  const allocation = earningAllocation({
    grossCents: input.capturedCents,
    originalCommissionCents: input.originalCommissionCents,
    refundedCents: refundCents,
    retainedProcessingFeeCents: input.retainedProcessingFeeCents,
    cancellation: true,
  });
  return {
    ruleApplied,
    refundCents,
    capturedCents: allocation.grossCents,
    barberInconvenienceCents: allocation.barberNetCents,
    platformRetainedCents: allocation.commissionCents,
    platformAfterProcessingCents: allocation.platformAfterProcessingCents,
  } as const;
}
