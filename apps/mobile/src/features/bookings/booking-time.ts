import { BOOKING_TYPE_VALUE } from '@quicktrimr/shared';

import type { BookingType } from '@quicktrimr/shared';

const appointment = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatBookingTime(instant: string) {
  return appointment.format(new Date(instant));
}

export function bookingAppointment(booking: {
  bookingType: BookingType;
  scheduledFor: string | null;
}) {
  return booking.scheduledFor
    ? formatBookingTime(booking.scheduledFor)
    : booking.bookingType === BOOKING_TYPE_VALUE.AVAILABLE_NOW
      ? 'Available Now'
      : 'Appointment time unavailable';
}
