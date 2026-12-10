import { z } from 'zod';

import {
  earningStatusSchema,
  integerCentsSchema,
  payoutStatusSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';

const cursor = z.string().min(1).max(130);
const bankStates = [
  'awaiting_confirmation',
  payoutStatusSchema.enum.paid,
  payoutStatusSchema.enum.failed,
  'canceled',
] as const;
const retryStates = [
  'bank_confirmed',
  'reconciling',
  'blocked',
  'awaiting_return',
  'scheduled_review',
  'awaiting_processing',
] as const;
const sections = [
  'items',
  'earnings',
  'attempts',
  'history',
  'alerts',
] as const;
const operationKinds = ['transfer', 'bank_payout'] as const;
const transferRef = z
  .string()
  .regex(/^tr_[A-Za-z0-9]+$/)
  .nullable();
const payoutRef = z
  .string()
  .regex(/^po_[A-Za-z0-9]+$/)
  .nullable();
const date = timestampSchema.nullable();
const code = z.string().regex(/^[a-z_.]+$/);
const batchRow = z.strictObject({
  reference: postgresUuidSchema,
  status: payoutStatusSchema,
  scheduledCutoff: date,
  recordedTotalCents: integerCentsSchema.nullable(),
});
const batch = batchRow.extend({
  itemTotalCents: integerCentsSchema,
  itemCount: z.number().int().nonnegative(),
  paidItemCount: z.number().int().nonnegative(),
  recordedFeeCents: integerCentsSchema.nullable(),
});
const item = z.strictObject({
  reference: postgresUuidSchema,
  batchId: postgresUuidSchema,
  barberId: postgresUuidSchema,
  status: payoutStatusSchema,
  amountCents: integerCentsSchema,
  transferId: transferRef,
  bankPayoutId: payoutRef,
  bankState: z.enum(bankStates).nullable(),
  estimatedArrival: date,
  attentionSince: timestampSchema,
  holdingDeadline: date,
  checkAfter: date,
  reason: code.nullable(),
  nextAction: z.string().nullable(),
  retryState: z.enum(retryStates),
  recordedFeeCents: integerCentsSchema.nullable(),
  latestAlertAt: date,
});
const hold = z.strictObject({
  reference: postgresUuidSchema,
  barberId: postgresUuidSchema,
  amountCents: integerCentsSchema,
  attentionSince: timestampSchema,
  scheduledCutoff: timestampSchema,
  reason: z.string(),
  nextAction: z.string(),
  latestAlertAt: date,
});
const earning = z.strictObject({
  reference: postgresUuidSchema,
  bookingId: postgresUuidSchema,
  status: earningStatusSchema,
  amountCents: integerCentsSchema,
});
const auditRow = {
  reference: postgresUuidSchema,
  createdAt: timestampSchema,
};
const attempt = z.strictObject({
  ...auditRow,
  operation: z.enum(operationKinds),
  transferId: transferRef,
  payoutId: payoutRef,
  confirmedNoEffect: z.boolean(),
  returnedAt: date,
  bankStatus: z.enum(bankStates).nullable(),
  isCurrent: z.boolean().nullable(),
});
const history = z.strictObject({
  ...auditRow,
  action: code,
  reason: code.nullable(),
  priorState: code.nullable(),
  nextState: code.nullable(),
});
const alert = z.strictObject({ ...auditRow, kind: code });

function page<Row extends z.ZodType>(row: Row) {
  return z.strictObject({ rows: z.array(row), nextCursor: cursor.nullable() });
}

export const adminPayoutBatchFilters = z.strictObject({
  status: payoutStatusSchema.optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  cursor: cursor.optional(),
});
export const adminPayoutAttentionFilters = z.strictObject({
  items: cursor.optional(),
  holds: cursor.optional(),
});
export const adminPayoutDetailQuery = z.strictObject({
  reference: postgresUuidSchema,
  section: z.enum(sections).optional(),
  cursor: cursor.optional(),
});
export const adminPayoutBatchListSchema = page(batchRow).extend({
  from: z.iso.date(),
  to: z.iso.date(),
});
export const adminPayoutAttentionSchema = z.strictObject({
  items: page(item),
  holds: page(hold),
  serverNow: timestampSchema,
});

function payoutDetail<
  Kind extends string,
  Section extends string,
  Record extends z.ZodType,
  Row extends z.ZodType,
>(kind: Kind, section: Section, record: Record, row: Row) {
  return page(row).extend({
    kind: z.literal(kind),
    section: z.literal(section),
    record,
    serverNow: timestampSchema,
  });
}
export const adminPayoutDetailSchema = z.union([
  payoutDetail('batch', 'items', batch, item),
  payoutDetail('item', 'earnings', item, earning),
  payoutDetail('item', 'attempts', item, attempt),
  payoutDetail('item', 'history', item, history),
  payoutDetail('item', 'alerts', item, alert),
  payoutDetail('hold', 'earnings', hold, earning),
  payoutDetail('hold', 'alerts', hold, alert),
]);

export type AdminPayoutBatchList = z.infer<typeof adminPayoutBatchListSchema>;
export type AdminPayoutAttention = z.infer<typeof adminPayoutAttentionSchema>;
export type AdminPayoutDetail = z.infer<typeof adminPayoutDetailSchema>;
export type AdminPayoutItem = z.infer<typeof item>;
export type AdminPayoutHold = z.infer<typeof hold>;
