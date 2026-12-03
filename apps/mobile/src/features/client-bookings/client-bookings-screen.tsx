import { Button, Card, StatusBadge, useTheme } from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';
import { Text } from 'react-native';

import { BookingList } from '@/features/bookings/booking-list';
import { bookingAppointment } from '@/features/bookings/booking-time';
import { queryKeys } from '@/lib/query/query-keys';

import { clientBookingNextStep } from './booking-presentation';
import { useReviewAction } from './use-review-action';

import type {
  ClientBookingsApi,
  ReviewableBooking,
} from './client-bookings-api';
import type { ClientBookingSummary } from '@quicktrimr/validation';

const emptyMessages = {
  active: 'You have no active bookings or requests.',
  upcoming: 'You have no upcoming appointments.',
  past: 'Your past bookings and requests will appear here.',
} as const;

function BookingCard({
  row,
  onOpen,
  focused,
  onReview,
}: {
  row: ReviewableBooking;
  onOpen: (row: ClientBookingSummary) => void;
  focused: boolean;
  onReview?: ((bookingId: string) => void) | undefined;
}) {
  const { typography } = useTheme();
  const review = useReviewAction(row, focused && Boolean(onReview));
  return (
    <Card variant="outlined">
      <StatusBadge status={row.status} />
      <Text accessibilityRole="header" style={typography.headline}>
        {row.serviceName ?? 'Barber service'}
      </Text>
      <Text style={typography.body}>
        {row.barberName ?? 'Barber details unavailable'} ·{' '}
        {bookingAppointment(row)}
      </Text>
      {row.servicePriceCents !== null ? (
        <Text style={typography.price}>
          {formatAudCents(row.servicePriceCents)}
        </Text>
      ) : null}
      <Text style={typography.caption}>
        {clientBookingNextStep[row.status]}
      </Text>
      <Button
        label={row.kind === 'request' ? 'View request' : 'View booking'}
        size="small"
        variant="secondary"
        onPress={() => onOpen(row)}
      />
      {review && onReview ? (
        <Button
          label={review}
          size="small"
          variant="secondary"
          onPress={() => onReview(row.id)}
        />
      ) : null}
    </Card>
  );
}

export function ClientBookingsScreen({
  api,
  userId,
  focused,
  onOpen,
  onReview,
}: {
  api: ClientBookingsApi;
  userId: string;
  focused: boolean;
  onOpen: (row: ClientBookingSummary) => void;
  onReview?: (bookingId: string) => void;
}) {
  return (
    <BookingList
      focused={focused}
      keyForSegment={(segment) =>
        queryKeys.bookings.clientList(userId, segment)
      }
      load={api.list}
      rowKey={(row) => `${row.kind}:${row.id}`}
      renderRow={(row) => (
        <BookingCard
          row={row}
          onOpen={onOpen}
          focused={focused}
          onReview={onReview}
        />
      )}
      emptyMessages={emptyMessages}
    />
  );
}
