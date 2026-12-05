import {
  ADMIN_CLIENT_SECTIONS,
  ADMIN_CLIENT_SETUP_FILTERS,
} from '@quicktrimr/shared';
import { z } from 'zod';

import {
  bookingStatusSchema,
  bookingTypeSchema,
  disputeStatusSchema,
  integerCentsSchema,
  paymentStatusSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';
import { requestObject } from '../request-object.ts';

import {
  adminCursorIsPaired,
  adminHistoryRowSchema,
  adminNextCursorSchema,
  optionalAdminCursor,
} from './admin-pagination.ts';
import { starRatingSchema } from './reviews.ts';

export const adminListClientsRequestSchema = requestObject({
  search: z.string().trim().optional(),
  setup: z.enum(ADMIN_CLIENT_SETUP_FILTERS).optional(),
  ...optionalAdminCursor,
}).refine(adminCursorIsPaired, { path: ['afterId'] });

export type AdminListClientsRequest = z.infer<
  typeof adminListClientsRequestSchema
>;

const customerSchema = z.strictObject({
  reference: postgresUuidSchema,
  displayName: z.string().nullable(),
  joinedAt: timestampSchema,
  onboardingComplete: z.boolean(),
});
export const adminListClientsResponseSchema = z.strictObject({
  rows: z.array(customerSchema),
  nextCursor: adminNextCursorSchema,
});
export type AdminListClientsResponse = z.infer<
  typeof adminListClientsResponseSchema
>;

export const adminReadClientDetailRequestSchema = requestObject({
  clientId: postgresUuidSchema,
  section: z.enum(ADMIN_CLIENT_SECTIONS).optional(),
  ...optionalAdminCursor,
}).refine(adminCursorIsPaired, { path: ['afterId'] });

export type AdminReadClientDetailRequest = z.infer<
  typeof adminReadClientDetailRequestSchema
>;

function historySection<
  Section extends (typeof ADMIN_CLIENT_SECTIONS)[number],
  Row extends z.ZodType,
>(section: Section, row: Row) {
  return z.strictObject({
    profile: customerSchema.extend({
      email: z.string().nullable(),
      mobile: z.string().nullable(),
    }),
    section: z.literal(section),
    rows: z.array(row),
    nextCursor: adminNextCursorSchema,
  });
}
export const adminReadClientDetailResponseSchema = z.discriminatedUnion(
  'section',
  [
    historySection(
      'addresses',
      adminHistoryRowSchema.extend({
        label: z.string().nullable(),
        street: z.string().nullable(),
        unit: z.string().nullable(),
        locality: z.string().nullable(),
        state: z.string().nullable(),
        postcode: z.string().nullable(),
        archived: z.boolean(),
      }),
    ),
    historySection(
      'bookings',
      adminHistoryRowSchema.extend({
        type: bookingTypeSchema,
        status: bookingStatusSchema,
      }),
    ),
    historySection(
      'payments',
      adminHistoryRowSchema.extend({
        status: paymentStatusSchema,
        grossCents: integerCentsSchema,
        refundedCents: integerCentsSchema,
      }),
    ),
    historySection(
      'disputes',
      adminHistoryRowSchema.extend({ status: disputeStatusSchema }),
    ),
    historySection(
      'reviews',
      adminHistoryRowSchema.extend({
        rating: starRatingSchema.nullable(),
        visible: z.boolean(),
      }),
    ),
  ],
);
export type AdminReadClientDetailResponse = z.infer<
  typeof adminReadClientDetailResponseSchema
>;
