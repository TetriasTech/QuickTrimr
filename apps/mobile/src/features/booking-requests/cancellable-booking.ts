import { BOOKING_STATUS_VALUE, type BookingStatus } from '@quicktrimr/shared';

const cancellablePaidStatuses = new Set<BookingStatus>([
  BOOKING_STATUS_VALUE.PAID_CONFIRMED,
  BOOKING_STATUS_VALUE.ON_THE_WAY,
  BOOKING_STATUS_VALUE.ARRIVED,
]);

export function canReviewBookingCancellation(status: BookingStatus) {
  return cancellablePaidStatuses.has(status);
}
