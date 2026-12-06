import { earningAllocation } from '@quicktrimr/domain';
import { DISPUTE_STATUS_VALUE as DISPUTE } from '@quicktrimr/shared';

import type { AdminResolutionPreview } from '@quicktrimr/validation';

export const financialOptions = {
  [DISPUTE.RESOLVED_CLIENT_REFUND]: 'Full customer refund',
  [DISPUTE.RESOLVED_PARTIAL_REFUND]: 'Partial customer refund',
  [DISPUTE.RESOLVED_BARBER_PAID]: 'Release barber earning',
} as const;
export const outcomeOptions = {
  ...financialOptions,
  [DISPUTE.RESOLVED_OPERATIONAL]: 'Operational closure',
} as const;
export type FinancialOutcome = keyof typeof financialOptions;
export type ResolutionOutcome = keyof typeof outcomeOptions;

export function partialRefundCents(text: string, maximum: number) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match?.[1]) return null;
  const cents =
    BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return cents > 0n && cents <= BigInt(maximum) ? Number(cents) : null;
}

export function resolutionImpact(
  preview: AdminResolutionPreview,
  outcome: FinancialOutcome,
  partialCents: number | null,
) {
  const remaining = preview.capturedCents - preview.refundedCents;
  const refundCents =
    outcome === DISPUTE.RESOLVED_CLIENT_REFUND
      ? remaining
      : outcome === DISPUTE.RESOLVED_BARBER_PAID
        ? 0
        : partialCents;
  if (
    refundCents === null ||
    (outcome === DISPUTE.RESOLVED_BARBER_PAID && preview.refundedCents !== 0) ||
    (outcome === DISPUTE.RESOLVED_PARTIAL_REFUND &&
      (!Number.isSafeInteger(refundCents) ||
        refundCents < 1 ||
        refundCents >= remaining))
  )
    return null;
  const allocation = earningAllocation({
    grossCents: preview.capturedCents,
    originalCommissionCents: preview.commissionCents,
    refundedCents: preview.refundedCents + refundCents,
    retainedProcessingFeeCents: preview.stripeFeeCents,
    cancellation: false,
  });
  return {
    refundCents,
    barberCents: allocation.barberNetCents,
    commissionCents: allocation.commissionCents,
    stripeFeeCents: preview.stripeFeeCents,
    platformNetCents: allocation.platformAfterProcessingCents,
  };
}
export type FinancialImpact = NonNullable<ReturnType<typeof resolutionImpact>>;
