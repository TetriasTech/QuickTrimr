import {
  BOOKING_STATUS_VALUE,
  CANCELLATION_REFUND_STATUS_VALUE,
  DISPUTE_STATUS_VALUE,
  EARNING_STATUS_VALUE,
  USER_ROLE_VALUE,
} from '@quicktrimr/shared';
import { z } from 'zod';

import {
  bookingTypeSchema,
  geographicPointSchema,
  integerCentsSchema,
  nonEmptyStringSchema,
  nonNegativeIntegerSchema,
  postgresUuidSchema,
  reliabilityLevelSchema,
  reviewTokenSchema,
  timestampSchema,
} from '../primitives.ts';
import { requestObject } from '../request-object.ts';

const cancellationRuleSchema = z.string().regex(/^RULE-CANCEL-\d+$/);

export const cancelBookingRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
  reason: nonEmptyStringSchema.optional(),
  preview: z.literal(true).optional(),
  reviewToken: reviewTokenSchema.optional(),
});
export type CancelBookingRequest = z.infer<typeof cancelBookingRequestSchema>;

export const cancellationRefundStatusSchema = z.enum(
  CANCELLATION_REFUND_STATUS_VALUE,
);

export const cancelBookingReceiptSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  status: z.literal(BOOKING_STATUS_VALUE.CANCELLED),
  refundCents: integerCentsSchema,
  refundStatus: cancellationRefundStatusSchema,
  barberInconvenienceCents: integerCentsSchema,
  platformRetainedCents: integerCentsSchema,
  capturedCents: integerCentsSchema,
  ruleApplied: cancellationRuleSchema,
});

export const clientCancellationPreviewSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  bookingType: bookingTypeSchema,
  evaluatedAtMs: z.number(),
  scheduledAtMs: z.number().nullable(),
  lateCancellationHours: z.number().int().positive(),
  refundPct: z.number().int().min(0).max(100),
  capturedCents: integerCentsSchema,
  reviewToken: reviewTokenSchema,
});
const barberCancellationStandingSchema = z.strictObject({
  level: reliabilityLevelSchema,
  cooldownUntil: timestampSchema.nullable(),
  recoveryEligibleAt: timestampSchema.nullable(),
  availableNowAllowed: z.boolean(),
  reviewRequired: z.boolean(),
  suspensionReviewEligible: z.boolean(),
  requiresHumanReinstatement: z.boolean(),
});
const barberCancellationConsequence = {
  recordsReliabilityOffence: z.boolean(),
  reliability: barberCancellationStandingSchema,
};
export const barberCancellationPreviewSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  refundCents: integerCentsSchema,
  barberInconvenienceCents: z.literal(0),
  ruleApplied: z.literal(['RULE-CANCEL-02', 'RULE-CANCEL-04']),
  ...barberCancellationConsequence,
  reviewToken: reviewTokenSchema,
});
export const barberCancellationReceiptSchema =
  cancelBookingReceiptSchema.extend({
    ...barberCancellationConsequence,
    barberInconvenienceCents: z.literal(0),
    ruleApplied: z.literal(['RULE-CANCEL-02', 'RULE-CANCEL-04']),
  });
export const cancelBookingResponseSchema = z.union([
  cancelBookingReceiptSchema,
  clientCancellationPreviewSchema,
  barberCancellationPreviewSchema,
  barberCancellationReceiptSchema,
]);
export type CancelBookingResponse = z.infer<typeof cancelBookingResponseSchema>;
export type CancelBookingReceipt = z.infer<typeof cancelBookingReceiptSchema>;
export type ClientCancellationPreview = z.infer<
  typeof clientCancellationPreviewSchema
>;
export type BarberCancellationPreview = z.infer<
  typeof barberCancellationPreviewSchema
>;
export type BarberCancellationReceipt = z.infer<
  typeof barberCancellationReceiptSchema
>;

export const markOnTheWayRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
});
export type MarkOnTheWayRequest = z.infer<typeof markOnTheWayRequestSchema>;

export const markOnTheWayResponseSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  status: z.literal(BOOKING_STATUS_VALUE.ON_THE_WAY),
  etaMinutes: z.null(),
  etaUnavailable: z.literal(true),
});

export type MarkOnTheWayResponse = z.infer<typeof markOnTheWayResponseSchema>;

export const markArrivedRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
});
export type MarkArrivedRequest = z.infer<typeof markArrivedRequestSchema>;
export const markArrivedResponseSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  status: z.literal(BOOKING_STATUS_VALUE.ARRIVED),
});
export type MarkArrivedResponse = z.infer<typeof markArrivedResponseSchema>;

export const updateEtaRequestSchema = z.union([
  requestObject({
    bookingId: postgresUuidSchema,
    action: z.union([
      z.literal('start'),
      z.literal('prepare'),
      z.literal('pause'),
      z.literal('stop'),
    ]),
  }),
  requestObject({
    bookingId: postgresUuidSchema,
    action: z.literal('sample'),
    samplePermit: postgresUuidSchema,
    ...geographicPointSchema.shape,
  }),
]);
export type UpdateEtaRequest = z.infer<typeof updateEtaRequestSchema>;

export const freshEtaSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  etaMinutes: nonNegativeIntegerSchema,
  etaUpdatedAt: timestampSchema,
  etaExpiresAt: timestampSchema,
});
export type FreshEta = z.infer<typeof freshEtaSchema>;

export const etaUnavailableSignalSchema = z.strictObject({
  id: postgresUuidSchema.optional(),
  invalidatedAt: timestampSchema,
});

export const updateEtaResponseSchema = z.union([
  freshEtaSchema,
  z.strictObject({
    bookingId: postgresUuidSchema,
    etaMinutes: z.null(),
    etaUpdatedAt: z.null(),
    etaExpiresAt: z.null(),
    sharing: z.boolean(),
    samplePermit: postgresUuidSchema.optional(),
  }),
]);
export type UpdateEtaResponse = z.infer<typeof updateEtaResponseSchema>;

export const markJobCompleteByBarberRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
});
export type MarkJobCompleteByBarberRequest = z.infer<
  typeof markJobCompleteByBarberRequestSchema
>;

export const markJobCompleteByBarberResponseSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  status: z.literal(BOOKING_STATUS_VALUE.COMPLETED_BY_BARBER),
  clientRespondBy: timestampSchema,
  earningStatus: z.literal(EARNING_STATUS_VALUE.PENDING),
});
export type MarkJobCompleteByBarberResponse = z.infer<
  typeof markJobCompleteByBarberResponseSchema
>;

export const confirmJobCompleteByClientRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
});
export type ConfirmJobCompleteByClientRequest = z.infer<
  typeof confirmJobCompleteByClientRequestSchema
>;

export const confirmJobCompleteByClientResponseSchema = z.strictObject({
  bookingId: postgresUuidSchema,
  status: z.literal(BOOKING_STATUS_VALUE.COMPLETED),
  earningStatus: z.literal(EARNING_STATUS_VALUE.AVAILABLE),
  completedBy: z.literal(USER_ROLE_VALUE.CLIENT).optional(),
});
export type ConfirmJobCompleteByClientResponse = z.infer<
  typeof confirmJobCompleteByClientResponseSchema
>;

const disputeTextSchema = z.string().trim().min(1);
export const openDisputeRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
  reasonCategory: disputeTextSchema,
  description: disputeTextSchema,
});
export type OpenDisputeRequest = z.infer<typeof openDisputeRequestSchema>;

export const openDisputeResponseSchema = z.strictObject({
  disputeId: postgresUuidSchema,
  status: z.literal(DISPUTE_STATUS_VALUE.OPEN),
  bookingStatus: z.literal(BOOKING_STATUS_VALUE.DISPUTED),
  earningStatus: z.literal(EARNING_STATUS_VALUE.PENDING),
});
export type OpenDisputeResponse = z.infer<typeof openDisputeResponseSchema>;
