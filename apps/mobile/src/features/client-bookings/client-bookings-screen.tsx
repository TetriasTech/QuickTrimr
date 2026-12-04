import { Button } from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';

import { BookingList } from '@/features/bookings/booking-list';
import { BookingListRow } from '@/features/bookings/booking-list-row';
import { bookingListAppointment } from '@/features/bookings/booking-time';
import { queryKeys } from '@/lib/query/query-keys';

import { useReviewAction } from './use-review-action';

import type {
  ClientBookingsApi,
  ReviewableBooking,
} from './client-bookings-api';
import type {
  ClientBookingSegment,
  ClientBookingSummary,
} from '@quicktrimr/validation';

const emptyMessages = {
  active: 'You have no active bookings or requests.',
  upcoming: 'You have no upcoming appointments.',
  past: 'Your past bookings and requests will appear here.',
} as const;

function ClientBookingRow({
  row,
  segment,
  onOpen,
  focused,
  onReview,
}: {
  row: ReviewableBooking;
  segment: ClientBookingSegment;
  onOpen: (row: ClientBookingSummary) => void;
  focused: boolean;
  onReview?: ((bookingId: string) => void) | undefined;
}) {
  const review = useReviewAction(row, focused && Boolean(onReview));
  return (
    <BookingListRow
      title={row.serviceName ?? 'Barber service'}
      detail={[row.barberName, bookingListAppointment(row, segment)]
        .filter(Boolean)
        .join(' · ')}
      price={
        row.servicePriceCents === null
          ? null
          : formatAudCents(row.servicePriceCents)
      }
      status={row.status}
      openLabel={row.kind === 'request' ? 'View request' : 'View booking'}
      onOpen={() => onOpen(row)}
      secondaryAction={
        review && onReview ? (
          <Button
            label={review}
            size="small"
            variant="ghost"
            style={{ alignSelf: 'flex-start' }}
            onPress={() => onReview(row.id)}
          />
        ) : null
      }
    />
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
      renderRow={(row, segment) => (
        <ClientBookingRow
          segment={segment}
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
