import { toIntegerCents } from '@quicktrimr/shared';

import { Money } from '@/components/admin/presentation';
import { BookingFacts } from '@/features/bookings/booking-presentation';

export function FinancialBreakdown({
  refundLabel = 'Customer refund',
  barberLabel = 'Barber entitlement',
  refundCents,
  barberCents,
  commissionCents,
  stripeFeeCents,
  platformNetCents,
}: {
  refundLabel?: string;
  barberLabel?: string;
  refundCents: number;
  barberCents: number;
  commissionCents: number;
  stripeFeeCents: number | null;
  platformNetCents: number | null;
}) {
  return (
    <BookingFacts
      rows={[
        [
          refundLabel,
          <Money key="refund" amount={toIntegerCents(refundCents)} />,
        ],
        [
          barberLabel,
          <Money key="barber" amount={toIntegerCents(barberCents)} />,
        ],
        [
          'QuickTrimr commission before fees',
          <Money key="commission" amount={toIntegerCents(commissionCents)} />,
        ],
        [
          'Stripe processing fee',
          stripeFeeCents === null ? (
            'Awaiting verification'
          ) : (
            <Money key="fee" amount={toIntegerCents(stripeFeeCents)} />
          ),
        ],
        [
          'QuickTrimr after fees',
          platformNetCents === null ? (
            'Awaiting verification'
          ) : (
            <Money key="net" amount={toIntegerCents(platformNetCents)} />
          ),
        ],
      ]}
    />
  );
}
