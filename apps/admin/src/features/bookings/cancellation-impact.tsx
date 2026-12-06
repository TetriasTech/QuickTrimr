import { earningAllocation } from '@quicktrimr/domain';

import { FinancialBreakdown } from '@/features/finance/financial-breakdown';

import type { AdminCancellationImpact } from '@quicktrimr/validation';

export function CancellationBreakdown({
  impact,
}: {
  impact: AdminCancellationImpact;
}) {
  const allocation = earningAllocation({
    grossCents: impact.capturedCents,
    originalCommissionCents: impact.commissionCents,
    refundedCents: impact.refundCents,
    retainedProcessingFeeCents: impact.stripeFeeCents,
    cancellation: true,
  });
  return (
    <div className="mt-4 border-t pt-4">
      <h3 className="mb-2 text-sm font-semibold">
        Cancellation financial breakdown
      </h3>
      <FinancialBreakdown
        refundLabel={
          impact.status === 'succeeded'
            ? 'Customer refunded'
            : 'Customer refund obligation'
        }
        barberLabel="Barber inconvenience entitlement"
        refundCents={impact.refundCents}
        barberCents={allocation.barberNetCents}
        commissionCents={allocation.commissionCents}
        stripeFeeCents={impact.stripeFeeCents}
        platformNetCents={allocation.platformAfterProcessingCents}
      />
    </div>
  );
}
