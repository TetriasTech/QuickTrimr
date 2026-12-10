import {
  toIntegerCents,
  MAPPED_STRIPE_REFUND_STATUS,
} from '@quicktrimr/shared';
import { z } from 'zod';

import {
  earningStatusSchema,
  integerCentsSchema,
  paymentStatusSchema,
  postgresIntegerCentsSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';

import { cancellationRefundStatusSchema } from './lifecycle.ts';

const refs = {
  reference: postgresUuidSchema,
  createdAt: timestampSchema,
  bookingId: postgresUuidSchema.nullable(),
  barberId: postgresUuidSchema.nullable(),
  grossCents: integerCentsSchema,
  originalCommissionCents: integerCentsSchema.nullable(),
  originalBarberCents: integerCentsSchema.nullable(),
  isCancellation: z.boolean(),
};
const signedCents = z.number().int().transform(toIntegerCents);
const payment = z.strictObject({
  ...refs,
  status: paymentStatusSchema,
  clientId: postgresUuidSchema.nullable(),
  earningId: postgresUuidSchema.nullable(),
  stripePaymentIntentId: z
    .string()
    .regex(/^pi_[A-Za-z0-9]+$/)
    .nullable(),
  capturedCents: integerCentsSchema,
  confirmedRefundedCents: integerCentsSchema,
  recordedRefundedCents: integerCentsSchema,
  retainedCommissionCents: integerCentsSchema.nullable(),
  barberEntitlementCents: integerCentsSchema.nullable(),
  retainedFeeCents: integerCentsSchema.nullable(),
  platformNetCents: signedCents.nullable(),
  cancellationRefundStatus: cancellationRefundStatusSchema.nullable(),
  requiresReview: z.boolean(),
});
const earning = z.strictObject({
  ...refs,
  status: earningStatusSchema,
  bookingId: postgresUuidSchema,
  barberId: postgresUuidSchema,
  paymentId: postgresUuidSchema.nullable(),
  commissionCents: integerCentsSchema,
  barberNetCents: integerCentsSchema,
});
export type AdminFinancialPayment = z.infer<typeof payment>;
export type AdminFinancialEarning = z.infer<typeof earning>;

const cursor = z.string().regex(/^[a-f0-9]{32}:[a-f0-9-]{36}$/);
const financialSections = ['refunds', 'reviews'] as const;
const providerReviewSources = [
  'bank_dispute',
  'unmatched_refund',
  'cancellation_refund_failed',
] as const;
const commonFilters = {
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  barberId: postgresUuidSchema.optional(),
  cursor: cursor.optional(),
  limit: z.number().int().positive().optional(),
};
export const adminFinancialPaymentFilters = z.strictObject({
  ...commonFilters,
  status: paymentStatusSchema.optional(),
  clientId: postgresUuidSchema.optional(),
  minGrossCents: postgresIntegerCentsSchema.optional(),
  maxGrossCents: postgresIntegerCentsSchema.optional(),
});
export const adminFinancialEarningFilters = z.strictObject({
  ...commonFilters,
  status: earningStatusSchema.optional(),
});
const count = z.number().int().nonnegative();
const list = {
  from: z.iso.date(),
  to: z.iso.date(),
  nextCursor: cursor.nullable(),
};
export const adminFinancialListSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...list,
    kind: z.literal('payments'),
    rows: z.array(payment),
    totals: z.strictObject({
      count,
      capturedCents: integerCentsSchema,
      refundedCents: integerCentsSchema,
      retainedCommissionCents: integerCentsSchema.nullable(),
      retainedFeeCents: integerCentsSchema.nullable(),
      platformNetCents: signedCents.nullable(),
      incompleteCommissionCount: count,
      incompleteFeeCount: count,
      incompleteNetCount: count,
    }),
  }),
  z.strictObject({
    ...list,
    kind: z.literal('earnings'),
    rows: z.array(earning),
    totals: z.strictObject({
      count,
      grossCents: integerCentsSchema,
      commissionCents: integerCentsSchema,
      barberNetCents: integerCentsSchema,
    }),
  }),
]);
export type AdminFinancialList = z.infer<typeof adminFinancialListSchema>;
export type AdminFinancialKind = AdminFinancialList['kind'];

export const adminFinancialDetailQuery = z.strictObject({
  reference: postgresUuidSchema,
  section: z.enum(financialSections).optional(),
  cursor: postgresUuidSchema.optional(),
  refund: postgresUuidSchema.optional(),
});
const refundRow = z.strictObject({
  reference: postgresUuidSchema,
  stripeReference: z.string().regex(/^re_[A-Za-z0-9]+$/),
  amountCents: integerCentsSchema,
  status: z.enum(MAPPED_STRIPE_REFUND_STATUS),
  isCancellation: z.boolean(),
});
const detail = { nextCursor: postgresUuidSchema.nullable() };
export const adminFinancialDetailSchema = z.union([
  z.strictObject({
    ...detail,
    kind: z.literal('payments'),
    record: payment,
    payment: z.null(),
    section: z.literal('refunds'),
    rows: z.array(refundRow),
  }),
  z.strictObject({
    ...detail,
    kind: z.literal('payments'),
    record: payment,
    payment: z.null(),
    section: z.literal('reviews'),
    rows: z.array(
      z.strictObject({
        reference: postgresUuidSchema,
        stripeReference: z.string().regex(/^(du|dp|re)_[A-Za-z0-9]+$/),
        amountCents: integerCentsSchema,
        status: z.string().regex(/^[a-z_]+$/),
        source: z.enum(providerReviewSources),
        createdAt: timestampSchema,
      }),
    ),
  }),
  z.strictObject({
    ...detail,
    kind: z.literal('earnings'),
    record: earning,
    payment: payment.nullable(),
    section: z.literal('refunds'),
    rows: z.array(refundRow),
  }),
]);
export type AdminFinancialDetail = z.infer<typeof adminFinancialDetailSchema>;
