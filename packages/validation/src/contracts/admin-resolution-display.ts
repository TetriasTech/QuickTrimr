import { ADMIN_REFUND_OPERATION_STATE } from '@quicktrimr/shared';
import { z } from 'zod';

import {
  disputeStatusSchema,
  postgresIntegerCentsSchema,
} from '../primitives.ts';

import {
  adminResolveDisputeRequestSchema,
  adminResolveDisputeResponseSchema,
} from './admin.ts';
import { cancellationRefundStatusSchema } from './lifecycle.ts';

const capture = {
  capturedCents: postgresIntegerCentsSchema.refine((amount) => amount > 0),
  commissionCents: postgresIntegerCentsSchema,
  stripeFeeCents: postgresIntegerCentsSchema.nullable(),
};

export const adminResolutionPreviewSchema = z
  .strictObject({
    ...capture,
    refundedCents: postgresIntegerCentsSchema,
  })
  .refine(
    ({ capturedCents, commissionCents, refundedCents }) =>
      commissionCents <= capturedCents && refundedCents < capturedCents,
  );
export type AdminResolutionPreview = z.infer<
  typeof adminResolutionPreviewSchema
>;

export const adminConfirmResolutionSchema = z.strictObject({
  preview: adminResolutionPreviewSchema,
  request: adminResolveDisputeRequestSchema,
});

export const adminResolutionContextSchema = z.strictObject({
  disputeStatus: disputeStatusSchema,
  preview: adminResolutionPreviewSchema.nullable(),
  operation: z
    .strictObject({
      state: z.enum(Object.values(ADMIN_REFUND_OPERATION_STATE)),
      canCheck: z.boolean(),
      wasSettled: z.boolean(),
      receipt: adminResolveDisputeResponseSchema.nullable(),
    })
    .nullable(),
  pendingRequest: adminResolveDisputeRequestSchema.nullable(),
});
export type AdminResolutionContext = z.infer<
  typeof adminResolutionContextSchema
>;

export const adminCancellationImpactSchema = z
  .strictObject({
    ...capture,
    status: cancellationRefundStatusSchema,
    refundCents: postgresIntegerCentsSchema,
  })
  .refine(
    ({ capturedCents, commissionCents, refundCents }) =>
      commissionCents <= capturedCents && refundCents <= capturedCents,
  );
export type AdminCancellationImpact = z.infer<
  typeof adminCancellationImpactSchema
>;
