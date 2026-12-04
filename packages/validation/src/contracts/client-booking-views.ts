import {
  CLIENT_BOOKING_SEGMENTS,
  PAYMENT_STATUS_VALUE,
} from '@quicktrimr/shared';
import { z } from 'zod';

import {
  bookingStatusSchema,
  bookingTypeSchema,
  nonEmptyStringSchema,
  postgresIntegerCentsSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';
import { requestObject } from '../request-object.ts';

import { cancelBookingReceiptSchema } from './lifecycle.ts';
import { savedReviewSchema } from './reviews.ts';

export const clientBookingSegmentSchema = z.enum(CLIENT_BOOKING_SEGMENTS);
const bookingKinds = ['booking', 'request'] as const;
const kindSchema = z.enum(bookingKinds);
const bookingActions = [
  'cancel_booking',
  'retry_payment',
  'confirm_complete',
  'report_issue',
] as const;
const paymentPresentation = [
  'held',
  PAYMENT_STATUS_VALUE.CAPTURED,
  'released',
  PAYMENT_STATUS_VALUE.CAPTURE_FAILED,
  PAYMENT_STATUS_VALUE.REFUNDED,
  PAYMENT_STATUS_VALUE.PARTIALLY_REFUNDED,
  'unverified',
] as const;
const cursorSchema = z.strictObject({
  segment: clientBookingSegmentSchema,
  sortAt: timestampSchema,
  id: postgresUuidSchema,
  kind: kindSchema,
});
const reviewStateSchema = z.strictObject({
  eligible: z.boolean(),
  deadline: timestampSchema.nullable(),
  reviewId: postgresUuidSchema.nullable(),
});
const summarySchema = z.strictObject({
  id: postgresUuidSchema,
  kind: kindSchema,
  bookingType: bookingTypeSchema,
  status: bookingStatusSchema,
  scheduledFor: timestampSchema.nullable(),
  statusChangedAt: timestampSchema,
  barberName: nonEmptyStringSchema.nullable(),
  serviceName: nonEmptyStringSchema.nullable(),
  servicePriceCents: postgresIntegerCentsSchema.nullable(),
  currency: z.literal('AUD'),
  review: reviewStateSchema.optional(),
});

export const clientBookingPageSchema = z.strictObject({
  items: z.array(summarySchema),
  nextCursor: cursorSchema.nullable(),
});

export const clientBookingDetailSchema = summarySchema.extend({
  kind: z.literal('booking'),
  servicePriceCents: postgresIntegerCentsSchema,
  requestId: postgresUuidSchema,
  requestedAt: timestampSchema,
  serviceAddress: nonEmptyStringSchema.nullable(),
  paymentPresentation: z.enum(paymentPresentation),
  recoveryEndsAt: timestampSchema.nullable(),
  actions: z.array(z.enum(bookingActions)),
  cancellation: cancelBookingReceiptSchema.nullable(),
  savedReview: savedReviewSchema.nullable().optional(),
  completion: z
    .strictObject({
      serverNow: timestampSchema,
      clientRespondBy: timestampSchema.nullable(),
    })
    .optional(),
});

export type ClientBookingSegment = z.infer<typeof clientBookingSegmentSchema>;
export type ClientBookingPage = z.infer<typeof clientBookingPageSchema>;
export type ClientBookingSummary = z.infer<typeof summarySchema>;
export type ClientBookingDetail = z.infer<typeof clientBookingDetailSchema>;

export const readClientBookingsRequestSchema = z.union([
  requestObject({
    bookingId: postgresUuidSchema,
    includeReviewDetails: z.literal(true).optional(),
  }),
  requestObject({
    segment: clientBookingSegmentSchema,
    cursor: cursorSchema.nullable().optional(),
    includeReviewDetails: z.literal(true).optional(),
  }),
]);
export type ReadClientBookingsRequest = z.infer<
  typeof readClientBookingsRequestSchema
>;

export const readClientBookingsResponseSchema = z.union([
  z.strictObject({
    booking: clientBookingDetailSchema.extend({ review: reviewStateSchema }),
    reviewServerNow: timestampSchema.optional(),
  }),
  z.strictObject({
    page: clientBookingPageSchema.extend({
      items: z.array(summarySchema.extend({ review: reviewStateSchema })),
    }),
    reviewServerNow: timestampSchema.optional(),
  }),
]);
export type ReadClientBookingsResponse = z.infer<
  typeof readClientBookingsResponseSchema
>;

const bookingUpdateCursorSchema = z.strictObject({
  id: postgresUuidSchema,
  kind: kindSchema,
  occurredAt: timestampSchema,
});

export const clientBookingUpdatesPageSchema = z.strictObject({
  items: z.array(
    bookingUpdateCursorSchema.extend({
      targetId: postgresUuidSchema,
      status: bookingStatusSchema,
      barberName: nonEmptyStringSchema.nullable(),
    }),
  ),
  nextCursor: bookingUpdateCursorSchema.nullable(),
});

export type ClientBookingUpdatesPage = z.infer<
  typeof clientBookingUpdatesPageSchema
>;
