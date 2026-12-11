import {
  ADMIN_OVERVIEW_ATTENTION_KINDS,
  ADMIN_REFUND_OPERATION_STATE,
  DISPUTE_STATUS_VALUE,
  EARNING_STATUS_VALUE,
} from '@quicktrimr/shared';
import { z } from 'zod';

import {
  bookingStatusSchema,
  disputeStatusSchema,
  earningStatusSchema,
  integerCentsSchema,
  nonEmptyStringSchema,
  nonNegativeIntegerSchema,
  paymentStatusSchema,
  payoutStatusSchema,
  postgresUuidSchema,
  postgresIntegerCentsSchema,
  reliabilityLevelSchema,
  timestampSchema,
} from '../primitives.ts';
import { requestObject } from '../request-object.ts';

export const latestDisputeNoticeResponseSchema = z.strictObject({
  notice: z
    .strictObject({
      disputeId: postgresUuidSchema,
      status: z.union([
        z.literal(DISPUTE_STATUS_VALUE.OPEN),
        z.literal(DISPUTE_STATUS_VALUE.UNDER_REVIEW),
      ]),
    })
    .nullable(),
});

export const latestPayoutAttentionNoticeSchema = z.strictObject({
  occurredAt: timestampSchema.nullable(),
});

const reasonSchema = nonEmptyStringSchema.refine(
  (value) => value.trim().length > 0,
  'Reason is required',
);
export const updateReviewAdminVisibilityRequestSchema = requestObject({
  reviewId: postgresUuidSchema,
  visible: z.boolean(),
  reason: reasonSchema,
});
export type UpdateReviewAdminVisibilityRequest = z.infer<
  typeof updateReviewAdminVisibilityRequestSchema
>;
export const updateReviewAdminVisibilityResponseSchema = z.strictObject({
  reviewId: postgresUuidSchema,
  visible: z.boolean(),
  auditLogId: postgresUuidSchema,
});
export type UpdateReviewAdminVisibilityResponse = z.infer<
  typeof updateReviewAdminVisibilityResponseSchema
>;

function orderedRange(
  value: { from?: string | undefined; to?: string | undefined },
  context: z.RefinementCtx,
) {
  if (
    value.from !== undefined &&
    value.to !== undefined &&
    Date.parse(value.from) > Date.parse(value.to)
  )
    context.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'Must not precede from',
    });
}
// The reviewed total is a freshness check, never a source of settled amounts.
const refundReview = {
  reason: z.string().trim().min(1),
  reviewedRefundedCents: postgresIntegerCentsSchema,
  replacesOperationId: postgresUuidSchema.optional(),
};
const positiveRefundCents = postgresIntegerCentsSchema.refine(
  (cents) => cents > 0,
);
const fullOrBarber = z.union([
  z.literal(DISPUTE_STATUS_VALUE.RESOLVED_CLIENT_REFUND),
  z.literal(DISPUTE_STATUS_VALUE.RESOLVED_BARBER_PAID),
]);
const partial = z.literal(DISPUTE_STATUS_VALUE.RESOLVED_PARTIAL_REFUND);
const operational = z.literal(DISPUTE_STATUS_VALUE.RESOLVED_OPERATIONAL);
const disputeIntent = { disputeId: postgresUuidSchema, ...refundReview };

export const adminResolveDisputeRequestSchema = z.discriminatedUnion(
  'outcome',
  [
    z.strictObject({ ...disputeIntent, outcome: fullOrBarber }),
    z.strictObject({
      ...disputeIntent,
      outcome: partial,
      refundCents: positiveRefundCents,
    }),
    z.discriminatedUnion('financialOutcome', [
      z.strictObject({
        ...disputeIntent,
        outcome: operational,
        financialOutcome: fullOrBarber,
      }),
      z.strictObject({
        ...disputeIntent,
        outcome: operational,
        financialOutcome: partial,
        refundCents: positiveRefundCents,
      }),
    ]),
  ],
);
export type AdminResolveDisputeRequest = z.infer<
  typeof adminResolveDisputeRequestSchema
>;
const operationAmounts = {
  operationId: postgresUuidSchema,
  bookingId: postgresUuidSchema,
  bookingStatus: bookingStatusSchema,
  refundCents: integerCentsSchema,
  refundedCents: integerCentsSchema,
  capturedCents: integerCentsSchema,
  barberNetCents: integerCentsSchema,
  platformRetainedCents: integerCentsSchema,
  retainedProcessingFeeCents: integerCentsSchema,
  platformAfterProcessingCents: z.number().int(),
  earningStatus: earningStatusSchema,
  auditLogId: postgresUuidSchema,
};
const financialOutcomeSchema = z.union([fullOrBarber, partial]);
export const adminResolveDisputeResponseSchema = z
  .strictObject({
    ...operationAmounts,
    disputeId: postgresUuidSchema,
    status: z.union([financialOutcomeSchema, operational]),
    financialOutcome: financialOutcomeSchema,
    resolvedAt: timestampSchema,
  })
  .superRefine((value, context) => {
    const expectedEarning =
      value.financialOutcome === DISPUTE_STATUS_VALUE.RESOLVED_CLIENT_REFUND
        ? EARNING_STATUS_VALUE.REVERSED
        : EARNING_STATUS_VALUE.AVAILABLE;
    if (
      value.earningStatus !== expectedEarning ||
      (value.status !== DISPUTE_STATUS_VALUE.RESOLVED_OPERATIONAL &&
        value.status !== value.financialOutcome)
    )
      context.addIssue({
        code: 'custom',
        path: ['earningStatus'],
        message: 'Resolution receipt is inconsistent',
      });
  });
export type AdminResolveDisputeResponse = z.infer<
  typeof adminResolveDisputeResponseSchema
>;

export const adminIssueRefundRequestSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  refundCents: positiveRefundCents,
  ...refundReview,
});
export type AdminIssueRefundRequest = z.infer<
  typeof adminIssueRefundRequestSchema
>;
export const adminIssueRefundResponseSchema = z.strictObject({
  ...operationAmounts,
  refundId: z.string().regex(/^re_[A-Za-z0-9]+$/),
  remainingRefundableCents: integerCentsSchema,
});
export type AdminIssueRefundResponse = z.infer<
  typeof adminIssueRefundResponseSchema
>;

export const adminRefundPendingResponseSchema = z.strictObject({
  operationId: postgresUuidSchema,
  refundStatus: z.literal(ADMIN_REFUND_OPERATION_STATE.PENDING),
});

export const adminUpdateReliabilityStateRequestSchema = requestObject({
  barberId: postgresUuidSchema,
  toLevel: reliabilityLevelSchema,
  reason: reasonSchema,
  correctedEventId: postgresUuidSchema.optional(),
});
export type AdminUpdateReliabilityStateRequest = z.infer<
  typeof adminUpdateReliabilityStateRequestSchema
>;
export const adminUpdateReliabilityStateResponseSchema = z.strictObject({
  barberId: postgresUuidSchema,
  level: reliabilityLevelSchema,
  previousLevel: reliabilityLevelSchema,
  eventId: postgresUuidSchema,
  overriddenByAdmin: z.literal(true),
  auditLogId: postgresUuidSchema,
});
export type AdminUpdateReliabilityStateResponse = z.infer<
  typeof adminUpdateReliabilityStateResponseSchema
>;

// RULE-ADMIN-BARBER-STATUS-ALIAS: same schemas; future handler must delegate too.
export const adminUpdateBarberStatusRequestSchema =
  adminUpdateReliabilityStateRequestSchema;
export type AdminUpdateBarberStatusRequest = z.infer<
  typeof adminUpdateBarberStatusRequestSchema
>;
export const adminUpdateBarberStatusResponseSchema =
  adminUpdateReliabilityStateResponseSchema;
export type AdminUpdateBarberStatusResponse = z.infer<
  typeof adminUpdateBarberStatusResponseSchema
>;

export const adminOverviewAttentionKindSchema = z.enum(
  ADMIN_OVERVIEW_ATTENTION_KINDS,
);
export type AdminOverviewAttentionKind = z.infer<
  typeof adminOverviewAttentionKindSchema
>;
const overviewBoundarySchema = z.union([z.iso.date(), timestampSchema]);
const overviewCursorSchema = z.strictObject({
  reference: postgresUuidSchema,
  createdAt: timestampSchema,
});
export const adminViewPlatformAnalyticsRequestSchema = requestObject({
  from: overviewBoundarySchema.optional(),
  to: overviewBoundarySchema.optional(),
  attention: adminOverviewAttentionKindSchema.optional(),
  afterAt: timestampSchema.optional(),
  afterId: postgresUuidSchema.optional(),
}).superRefine((value, ctx) => {
  if (value.from === undefined || value.to === undefined) {
    if (value.from !== value.to)
      ctx.addIssue({
        code: 'custom',
        path: [value.from === undefined ? 'from' : 'to'],
        message: 'Choose both dates',
      });
  } else if (value.from.includes('T') !== value.to.includes('T')) {
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'Use matching date formats',
    });
  } else orderedRange(value, ctx);
  if (
    (value.afterAt === undefined) !== (value.afterId === undefined) ||
    (value.afterId !== undefined && value.attention === undefined)
  )
    ctx.addIssue({
      code: 'custom',
      path: ['afterId'],
      message: 'Invalid attention page',
    });
});
export type AdminViewPlatformAnalyticsRequest = z.infer<
  typeof adminViewPlatformAnalyticsRequestSchema
>;
export const adminViewPlatformAnalyticsResponseSchema = z.strictObject({
  clientCount: nonNegativeIntegerSchema,
  barberCount: nonNegativeIntegerSchema,
  activeBookingCount: nonNegativeIntegerSchema,
  openDisputeCount: nonNegativeIntegerSchema,
  paymentCounts: z.array(
    z.strictObject({
      status: paymentStatusSchema,
      count: nonNegativeIntegerSchema,
    }),
  ),
  earningCounts: z.array(
    z.strictObject({
      status: earningStatusSchema,
      count: nonNegativeIntegerSchema,
    }),
  ),
  captureFailedCount: nonNegativeIntegerSchema,
  acceptedPendingPaymentCount: nonNegativeIntegerSchema,
  failedPayoutItemCount: nonNegativeIntegerSchema,
  range: z.strictObject({
    from: z.iso.date(),
    to: z.iso.date(),
    timezone: nonEmptyStringSchema,
    maxDays: z.number().int().positive(),
  }),
  attention: z
    .strictObject({
      kind: adminOverviewAttentionKindSchema,
      rows: z.array(
        overviewCursorSchema.extend({
          status: z.union([
            bookingStatusSchema,
            paymentStatusSchema,
            disputeStatusSchema,
            payoutStatusSchema,
          ]),
        }),
      ),
      nextCursor: overviewCursorSchema.nullable(),
    })
    .nullable(),
});
export type AdminViewPlatformAnalyticsResponse = z.infer<
  typeof adminViewPlatformAnalyticsResponseSchema
>;
