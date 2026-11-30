import { PAYMENT_STATUS_VALUE } from '@quicktrimr/shared';
import { formatAudCents } from '@quicktrimr/ui/presentation';

import type { BookingStatus } from '@quicktrimr/shared';
import type {
  ClientBookingDetail,
  ClientBookingSummary,
} from '@quicktrimr/validation';

export const clientBookingNextStep = {
  requested:
    'Open your request to check whether your barber has replied or payment authorisation is needed.',
  expired: 'The response window ended. You can send a new request.',
  declined: 'Your barber declined this request. You can choose another barber.',
  accepted_pending_payment:
    'Your barber accepted. We’re processing your payment. If it fails, check here to see whether you can retry.',
  paid_confirmed:
    'Your booking is confirmed. Check your service details before the appointment.',
  on_the_way: 'Your barber marked that they’re on the way.',
  arrived: 'Your barber marked that they’ve arrived at the service address.',
  completed_by_barber:
    'Your barber marked the service complete. Check for a completion prompt.',
  completed_by_client:
    'You marked the service complete. There’s nothing else you need to do here.',
  completion_prompt_sent: 'Check your completion prompt for the next step.',
  completed:
    'Your service is complete. The booking details are available here.',
  cancelled:
    'This booking or request was cancelled. Check any payment update here.',
  disputed: 'A dispute is open. Check back for the outcome.',
  refunded: 'A refund was recorded. Check your payment details below.',
  admin_resolved:
    'QuickTrimr resolved this booking. Check the payment details for any recorded changes.',
} satisfies Record<BookingStatus, string>;

export function bookingNextStep(
  booking: ClientBookingDetail,
  canRetry: boolean,
) {
  if (booking.status !== 'accepted_pending_payment')
    return clientBookingNextStep[booking.status];
  if (booking.actions.includes('retry_payment'))
    return canRetry && booking.recoveryEndsAt
      ? `Your barber accepted, but the payment didn’t go through. Retry by ${appointment.format(new Date(booking.recoveryEndsAt))}.`
      : 'Your barber accepted, but the payment didn’t go through. Check back for an update.';
  if (
    booking.paymentPresentation === PAYMENT_STATUS_VALUE.CAPTURE_FAILED ||
    booking.paymentPresentation === 'released'
  )
    return 'Your payment didn’t go through. We’re checking the final payment status. Check back for an update.';
  return clientBookingNextStep.accepted_pending_payment;
}

const appointment = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function bookingAppointment(row: ClientBookingSummary) {
  return row.scheduledFor
    ? appointment.format(new Date(row.scheduledFor))
    : row.bookingType === 'available_now'
      ? 'Available Now'
      : 'Appointment time unavailable';
}

export function bookingRequestDate(booking: ClientBookingDetail) {
  return appointment.format(new Date(booking.requestedAt));
}

export function bookingPaymentLabel(booking: ClientBookingDetail) {
  const amount = formatAudCents(booking.servicePriceCents);
  return {
    held: `${amount} held on your card`,
    captured: `${amount} charged`,
    released: 'Card hold released',
    [PAYMENT_STATUS_VALUE.CAPTURE_FAILED]: 'Payment did not go through',
    refunded: 'Refund issued',
    partially_refunded: 'Partial refund issued',
    unverified: 'Payment status unavailable',
  }[booking.paymentPresentation];
}
