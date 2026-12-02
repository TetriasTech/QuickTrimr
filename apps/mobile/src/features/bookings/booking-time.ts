import { BOOKING_TYPE_VALUE } from '@quicktrimr/shared';

import type { BookingType } from '@quicktrimr/shared';

const appointment = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatBookingTime(instant: string) {
  return appointment.format(new Date(instant));
}

export function formatCountdown(seconds: number) {
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  const tail = `${twoDigits(minutes % 60)}:${twoDigits(seconds % 60)}`;
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${tail}` : tail;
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
