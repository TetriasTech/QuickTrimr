import { Badge, Button, Card, spacing, useTheme } from '@quicktrimr/ui';
import {
  formatAudCents,
  getStatusPresentation,
} from '@quicktrimr/ui/presentation';
import { Text, View } from 'react-native';

import type {
  BarberEarningsPage,
  OwnPayoutStatus,
} from '@quicktrimr/validation';

type Earning = BarberEarningsPage['earnings'][number];
type Payout = OwnPayoutStatus['items'][number];

export function EarningCard({
  earning,
  date,
  onBooking,
}: {
  earning: Earning;
  date: Intl.DateTimeFormat;
  onBooking: (bookingId: string) => void;
}) {
  const { typography } = useTheme();
  const status = getStatusPresentation('earning', earning.status);
  const amounts = [
    [earning.inconvenience ? 'Original gross' : 'Gross', earning.grossCents],
    ['Commission', earning.commissionCents],
    ['Your earning', earning.barberNetCents],
  ] as const;
  return (
    <Card variant="outlined">
      <Text accessibilityRole="header" style={typography.headline}>
        {earning.inconvenience
          ? 'Cancellation inconvenience earning'
          : 'Booking earning'}
      </Text>
      <Text style={typography.caption}>
        {date.format(new Date(earning.createdAt))}
      </Text>
      <Badge label={status.label} tone={status.tone} />
      {amounts.map(([label, amount]) => (
        <View
          key={label}
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            gap: spacing.sm,
          }}
        >
          <Text style={[typography.body, { flexShrink: 1 }]}>{label}</Text>
          <Text style={typography.headline}>{formatAudCents(amount)}</Text>
        </View>
      ))}
      <Button
        label="View booking"
        variant="secondary"
        size="small"
        onPress={() => onBooking(earning.bookingId)}
      />
    </Card>
  );
}

const holdLabels: Readonly<Record<string, string>> = {
  account_action_required: 'Stripe account action required',
  financial_review: 'Earnings under review',
  awaiting_settlement: 'Waiting for funds to settle',
  bank_payout_failed: 'Bank payout failed',
  provider_outcome_unknown: 'Checking payout with Stripe',
};

export function PayoutCard({
  item,
  date,
}: {
  item: Payout;
  date: Intl.DateTimeFormat;
}) {
  const { typography } = useTheme();
  const status = getStatusPresentation('payout', item.status);
  const canEstimate =
    (item.status === 'queued' || item.status === 'processing') && !item.reason;
  const onHold = item.status !== 'paid' && item.reason !== null;
  const failed = item.status === 'failed' || item.status === 'cancelled';
  return (
    <Card variant="outlined">
      <Text style={typography.title}>{formatAudCents(item.amountCents)}</Text>
      <Badge label={status.label} tone={status.tone} />
      <Text style={typography.caption}>
        Scheduled processing · {date.format(new Date(item.scheduledCutoff))}
      </Text>
      {canEstimate ? (
        <Text style={typography.body}>
          {item.estimatedArrival
            ? `Estimated bank arrival · ${date.format(new Date(item.estimatedArrival))}`
            : 'A bank arrival estimate is unavailable.'}
        </Text>
      ) : null}
      {onHold || failed ? (
        <>
          <Text style={typography.headline}>
            {(item.reason && holdLabels[item.reason]) || 'Payout on hold'}
          </Text>
          <Text style={typography.body}>
            {item.nextAction ??
              'Your earning stays queued while QuickTrimr checks this payout.'}
          </Text>
          {item.checkAfter ? (
            <Text style={typography.caption}>
              Next review · {date.format(new Date(item.checkAfter))}
            </Text>
          ) : null}
          <Text style={typography.caption}>
            A retry depends on payout eligibility and confirmation from Stripe.
          </Text>
        </>
      ) : null}
    </Card>
  );
}
