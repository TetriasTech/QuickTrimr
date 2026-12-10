import { earningAllocation } from '@quicktrimr/domain';
import {
  adminCancellationImpactSchema,
  adminResolutionPreviewSchema,
} from '@quicktrimr/validation';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { CancellationBreakdown } from '@/features/bookings/cancellation-impact';
import {
  partialRefundCents,
  resolutionImpact,
} from '@/features/disputes/resolution';

const quote = adminResolutionPreviewSchema.parse({
  capturedCents: 4503,
  commissionCents: 900,
  refundedCents: 0,
  stripeFeeCents: 107,
});

describe('admin dispute financial review', () => {
  it('accepts whole cents within the partial-refund bound', () => {
    expect(partialRefundCents(' 45.02 ', 4502)).toBe(4502);
    expect(partialRefundCents('0.01', 4502)).toBe(1);
    for (const text of ['45.03', '0.00', '1.999', '-1', '1e2', '']) {
      expect(partialRefundCents(text, 4502)).toBeNull();
    }
  });

  it('matches shared service allocation across outcomes and keeps fee uncertainty explicit', () => {
    const cases = [
      ['resolved_client_refund', null, 4503],
      ['resolved_partial_refund', 2001, 2001],
      ['resolved_barber_paid', null, 0],
    ] as const;
    for (const [outcome, cents, expected] of cases) {
      const domain = earningAllocation({
        grossCents: 4503,
        originalCommissionCents: 900,
        refundedCents: expected,
        retainedProcessingFeeCents: 107,
        cancellation: false,
      });
      expect(resolutionImpact(quote, outcome, cents)).toEqual({
        refundCents: expected,
        barberCents: domain.barberNetCents,
        commissionCents: domain.commissionCents,
        stripeFeeCents: 107,
        platformNetCents: domain.platformAfterProcessingCents,
      });
    }
    expect(resolutionImpact(quote, 'resolved_partial_refund', 4503)).toBeNull();
    expect(
      resolutionImpact(
        { ...quote, stripeFeeCents: null },
        'resolved_client_refund',
        null,
      )?.platformNetCents,
    ).toBeNull();
  });

  it('uses the remaining captured balance and the original commission after a prior refund', () => {
    const prior = adminResolutionPreviewSchema.parse({
      ...quote,
      refundedCents: 500,
    });
    expect(
      resolutionImpact(prior, 'resolved_client_refund', null)?.refundCents,
    ).toBe(4003);
    expect(resolutionImpact(prior, 'resolved_barber_paid', null)).toBeNull();
    expect(resolutionImpact(prior, 'resolved_partial_refund', 1501)).toEqual({
      refundCents: 1501,
      barberCents: 2002,
      commissionCents: 500,
      stripeFeeCents: 107,
      platformNetCents: 393,
    });
  });
});

it('labels cancellation obligations and shows zero commission with a negative net position', () => {
  const impact = adminCancellationImpactSchema.parse({
    status: 'pending',
    capturedCents: 4503,
    commissionCents: 900,
    refundCents: 3378,
    stripeFeeCents: 107,
  });
  const html = renderToStaticMarkup(<CancellationBreakdown impact={impact} />);
  expect(html).toContain('Customer refund obligation');
  expect(html).toContain('Barber inconvenience entitlement');
  expect(html).toContain('A$11.25');
  expect(html).toContain('A$0.00');
  expect(html).toContain('-A$1.07');
  const unverified = renderToStaticMarkup(
    <CancellationBreakdown impact={{ ...impact, stripeFeeCents: null }} />,
  );
  expect(unverified).toContain('Awaiting verification');
  expect(unverified).not.toContain('-A$1.07');
});
