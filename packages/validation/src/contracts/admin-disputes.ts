import {
  ADMIN_BOOKING_SECTIONS,
  ADMIN_DISPUTE_FILTERS,
} from '@quicktrimr/shared';
import { z } from 'zod';

import {
  disputeStatusSchema,
  integerCentsSchema,
  nonEmptyStringSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';
import { requestObject } from '../request-object.ts';

import {
  adminBookingPaymentRowSchema,
  adminGetBookingDetailResponseSchema,
} from './admin-bookings.ts';

export const adminDisputeStatusFilterSchema = z.enum(ADMIN_DISPUTE_FILTERS);
const cursor = postgresUuidSchema.nullable();
const queueCursor = z
  .string()
  .regex(/^[a-z_]+:[01]:[0-9a-f-]{36}$/i)
  .nullable();
const dispute = z.strictObject({
  disputeId: postgresUuidSchema,
  bookingId: postgresUuidSchema,
  status: disputeStatusSchema,
  createdAt: timestampSchema,
  heldEarningCents: integerCentsSchema.nullable(),
});

export const adminListDisputesRequestSchema = requestObject({
  statusFilter: adminDisputeStatusFilterSchema.optional(),
  cursor: queueCursor.optional(),
  limit: z.number().int().positive().optional(),
});
export type AdminListDisputesRequest = z.infer<
  typeof adminListDisputesRequestSchema
>;
export const adminListDisputesResponseSchema = z.strictObject({
  results: z.array(dispute),
  nextCursor: queueCursor,
  evaluatedAt: timestampSchema,
});
export type AdminListDisputesResponse = z.infer<
  typeof adminListDisputesResponseSchema
>;

const participant = z.strictObject({
  reference: postgresUuidSchema,
  displayName: z.string().nullable(),
});
export const adminGetDisputeDetailRequestSchema = requestObject({
  disputeId: postgresUuidSchema,
  section: z.enum(ADMIN_BOOKING_SECTIONS).optional(),
  cursor: cursor.optional(),
});
export type AdminGetDisputeDetailRequest = z.infer<
  typeof adminGetDisputeDetailRequestSchema
>;
export const adminGetDisputeDetailResponseSchema = z.strictObject({
  dispute: dispute.extend({
    reasonCategory: nonEmptyStringSchema.nullable(),
    description: nonEmptyStringSchema.nullable(),
    customer: participant,
    barber: participant,
  }),
  bookingRecord: adminGetBookingDetailResponseSchema,
  latestPayment: adminBookingPaymentRowSchema.nullable(),
});
export type AdminGetDisputeDetailResponse = z.infer<
  typeof adminGetDisputeDetailResponseSchema
>;
