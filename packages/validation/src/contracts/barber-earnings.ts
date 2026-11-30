import { z } from 'zod';

import {
  earningStatusSchema,
  integerCentsSchema,
  payoutStatusSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';

const earningCursorSchema = z.strictObject({
  id: postgresUuidSchema,
  createdAt: timestampSchema,
});
const earningSummarySchema = z.strictObject({
  pending: integerCentsSchema,
  available: integerCentsSchema,
  queued_for_payout: integerCentsSchema,
  paid_out: integerCentsSchema,
});

export const ownPayoutStatusSchema = z.strictObject({
  timezone: z.string().min(1),
  nextProcessingAt: timestampSchema,
  items: z.array(
    z.strictObject({
      id: postgresUuidSchema,
      batchId: postgresUuidSchema,
      barberId: postgresUuidSchema,
      status: payoutStatusSchema,
      amountCents: integerCentsSchema,
      scheduledCutoff: timestampSchema,
      reason: z.string().nullable(),
      heldAt: timestampSchema.nullable(),
      nextAction: z.string().nullable(),
      checkAfter: timestampSchema.nullable(),
      estimatedArrival: timestampSchema.nullable(),
      holdingDeadline: timestampSchema.nullable(),
    }),
  ),
  holds: z.array(
    z.strictObject({
      barberId: postgresUuidSchema,
      balanceCents: integerCentsSchema,
      reason: z.string(),
      nextAction: z.string(),
      openedAt: timestampSchema,
    }),
  ),
  nextItemCursor: postgresUuidSchema.nullable(),
  nextHoldCursor: postgresUuidSchema.nullable(),
});

const earningEntrySchema = earningCursorSchema.extend({
  bookingId: postgresUuidSchema,
  status: earningStatusSchema,
  grossCents: integerCentsSchema,
  commissionCents: integerCentsSchema,
  barberNetCents: integerCentsSchema,
  inconvenience: z.boolean(),
});

export const barberEarningsPageSchema = z.strictObject({
  summary: z
    .strictObject({
      totals: earningSummarySchema,
      payout: ownPayoutStatusSchema,
    })
    .nullable(),
  earnings: z.array(earningEntrySchema),
  nextCursor: earningCursorSchema.nullable(),
});

export type BarberEarningsPage = z.infer<typeof barberEarningsPageSchema>;
export type OwnPayoutStatus = z.infer<typeof ownPayoutStatusSchema>;
