import { CANCELLATION_REFUND_STATUS_VALUE } from './enums/cancellation-refund-status.ts';
import { PAYMENT_STATUS_VALUE } from './enums/payment-status.ts';

export const ADMIN_BOOKING_SECTIONS = [
  'history',
  'payments',
  'disputes',
  'refunds',
] as const;

export const BOOKING_CAPTURE_FAILURE_REASONS = [
  PAYMENT_STATUS_VALUE.CAPTURE_FAILED,
  'authorisation_expired',
] as const;

// Stripe's mapped refund states include outcomes beyond a cancellation workflow.
export const MAPPED_STRIPE_REFUND_STATUS = [
  CANCELLATION_REFUND_STATUS_VALUE.PENDING,
  'requires_action',
  CANCELLATION_REFUND_STATUS_VALUE.SUCCEEDED,
  CANCELLATION_REFUND_STATUS_VALUE.FAILED,
  'canceled',
] as const;
