import {
  ADMIN_BOOKING_SECTIONS,
  BOOKING_CAPTURE_FAILURE_REASONS,
  BOOKING_STATUS_VALUE,
  EARNING_STATUS_VALUE,
  MAPPED_STRIPE_REFUND_STATUS,
} from '@quicktrimr/shared';
import { z } from 'zod';

import {
  bookingStatusSchema,
  bookingTypeSchema,
  disputeStatusSchema,
  earningStatusSchema,
  integerCentsSchema,
  nonEmptyStringSchema,
  paymentStatusSchema,
  postgresUuidSchema,
  requestStatusSchema,
  timestampSchema,
  userRoleSchema,
} from '../primitives.ts';
import { requestObject } from '../request-object.ts';

import { adminHistoryRowSchema } from './admin-pagination.ts';
import { cancellationRefundStatusSchema } from './lifecycle.ts';

const dateBoundary = z.union([z.iso.date(), timestampSchema]);
const cursor = postgresUuidSchema.nullable();
export const adminListBookingsRequestSchema = requestObject({
  reference: postgresUuidSchema.optional(),
  statusFilter: bookingStatusSchema.optional(),
  bookingType: bookingTypeSchema.optional(),
  clientId: postgresUuidSchema.optional(),
  barberId: postgresUuidSchema.optional(),
  from: dateBoundary.optional(),
  to: dateBoundary.optional(),
  cursor: cursor.optional(),
  limit: z.number().int().positive().optional(),
}).refine(
  ({ from, to }) =>
    !from ||
    !to ||
    (from.length === 10) !== (to.length === 10) ||
    Date.parse(from) <= Date.parse(to),
  { path: ['to'], message: 'Must not precede from' },
);
export type AdminListBookingsRequest = z.infer<
  typeof adminListBookingsRequestSchema
>;

const bookingSummary = z.strictObject({
  bookingId: postgresUuidSchema,
  status: bookingStatusSchema,
  bookingType: bookingTypeSchema,
  clientId: postgresUuidSchema,
  barberId: postgresUuidSchema,
  scheduledFor: timestampSchema.nullable(),
  createdAt: timestampSchema,
  grossCents: integerCentsSchema,
});
export const adminListBookingsResponseSchema = z.strictObject({
  results: z.array(bookingSummary),
  nextCursor: cursor,
});
export type AdminListBookingsResponse = z.infer<
  typeof adminListBookingsResponseSchema
>;

export const adminGetBookingDetailRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
  section: z.enum(ADMIN_BOOKING_SECTIONS).optional(),
  cursor: cursor.optional(),
});
export type AdminGetBookingDetailRequest = z.infer<
  typeof adminGetBookingDetailRequestSchema
>;

const percent = z.number().finite().nonnegative().max(100);
const stripePaymentIntentId = z.string().regex(/^pi_[A-Za-z0-9]+$/);
const base = {
  booking: bookingSummary,
  completionOverrideDue: z.boolean().default(false),
  request: z.strictObject({
    requestId: postgresUuidSchema,
    status: requestStatusSchema,
    createdAt: timestampSchema,
    expiresAt: timestampSchema.nullable(),
    serviceName: z.string().nullable(),
    servicePriceCents: integerCentsSchema,
    commissionPctSnapshot: percent,
    commissionCents: integerCentsSchema,
    barberNetCents: integerCentsSchema,
    cancellationRefundPct: percent.nullable(),
    cancellationInconveniencePct: percent.nullable(),
    lateCancelWindowHours: z.number().positive().nullable(),
  }),
  earning: z
    .strictObject({
      earningId: postgresUuidSchema,
      status: earningStatusSchema,
      barberNetCents: integerCentsSchema,
    })
    .nullable(),
  cancellation: z
    .strictObject({
      ruleApplied: nonEmptyStringSchema,
      status: cancellationRefundStatusSchema,
      confirmedAt: timestampSchema,
      actorId: postgresUuidSchema,
      refundCents: integerCentsSchema,
      barberInconvenienceCents: integerCentsSchema,
    })
    .nullable(),
  nextCursor: cursor,
};

function detailSection<
  Section extends (typeof ADMIN_BOOKING_SECTIONS)[number],
  Row extends z.ZodType,
>(section: Section, row: Row) {
  return z.strictObject({
    ...base,
    section: z.literal(section),
    rows: z.array(row),
  });
}

export const adminGetBookingDetailResponseSchema = z.discriminatedUnion(
  'section',
  [
    detailSection(
      'history',
      adminHistoryRowSchema.extend({
        fromStatus: bookingStatusSchema.nullable(),
        toStatus: bookingStatusSchema,
        actorId: postgresUuidSchema.nullable(),
        actorRole: userRoleSchema.nullable(),
        reason: nonEmptyStringSchema,
      }),
    ),
    detailSection(
      'payments',
      adminHistoryRowSchema.extend({
        status: paymentStatusSchema,
        grossCents: integerCentsSchema,
        capturedCents: integerCentsSchema.nullable(),
        refundedCents: integerCentsSchema,
        stripePaymentIntentId: stripePaymentIntentId.nullable(),
        retiredStripePaymentIntentId: stripePaymentIntentId.nullable(),
        retiredAt: timestampSchema.nullable(),
        captureFailureReason: z
          .enum(BOOKING_CAPTURE_FAILURE_REASONS)
          .nullable(),
        recoveryDeadline: timestampSchema.nullable(),
      }),
    ),
    detailSection(
      'disputes',
      adminHistoryRowSchema.extend({
        status: disputeStatusSchema,
        reasonCategory: nonEmptyStringSchema.nullable(),
      }),
    ),
    detailSection(
      'refunds',
      z.strictObject({
        reference: postgresUuidSchema,
        paymentId: postgresUuidSchema,
        refundId: z.string().regex(/^re_[A-Za-z0-9]+$/),
        status: z.enum(MAPPED_STRIPE_REFUND_STATUS),
        refundCents: integerCentsSchema,
        isCancellation: z.boolean(),
      }),
    ),
  ],
);
export type AdminGetBookingDetailResponse = z.infer<
  typeof adminGetBookingDetailResponseSchema
>;

export const adminOverrideBookingStatusRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
  toStatus: bookingStatusSchema,
  reason: z.string().trim().min(1),
});
export type AdminOverrideBookingStatusRequest = z.infer<
  typeof adminOverrideBookingStatusRequestSchema
>;
export const adminOverrideBookingStatusResponseSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  status: z.literal(BOOKING_STATUS_VALUE.COMPLETED),
  earningStatus: z.literal(EARNING_STATUS_VALUE.AVAILABLE),
  auditLogId: postgresUuidSchema,
});
export type AdminOverrideBookingStatusResponse = z.infer<
  typeof adminOverrideBookingStatusResponseSchema
>;
