import { z } from 'zod';

import {
  bookingTypeSchema,
  nonEmptyStringSchema,
  postgresIntegerCentsSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';

import { barberBookingStatusSchema } from './barber-request-inbox.ts';
import { clientBookingSegmentSchema } from './client-booking-views.ts';

const summarySchema = barberBookingStatusSchema
  .pick({ id: true, status: true })
  .extend({
    bookingType: bookingTypeSchema,
    scheduledFor: timestampSchema.nullable(),
    statusChangedAt: timestampSchema,
    suburb: nonEmptyStringSchema.nullable(),
    serviceName: nonEmptyStringSchema.nullable(),
    grossCents: postgresIntegerCentsSchema,
    barberNetCents: postgresIntegerCentsSchema,
    currency: z.literal('AUD'),
  });

export const barberBookingPageSchema = z.strictObject({
  items: z.array(summarySchema),
  nextCursor: z
    .strictObject({
      segment: clientBookingSegmentSchema,
      sortAt: timestampSchema,
      id: postgresUuidSchema,
    })
    .nullable(),
});

export const barberBookingDetailSchema = summarySchema.extend({
  ...barberBookingStatusSchema.pick({ captureNotice: true, cancellation: true })
    .shape,
  actions: z.array(
    z.union([
      z.literal('cancel_booking'),
      z.literal('mark_on_the_way'),
      z.literal('mark_arrived'),
      z.literal('mark_job_complete'),
    ]),
  ),
  clientRespondBy: timestampSchema.optional(),
  client: z
    .strictObject({
      displayName: nonEmptyStringSchema.nullable(),
      phone: nonEmptyStringSchema.nullable(),
      address: z.strictObject({
        line1: nonEmptyStringSchema,
        unit: nonEmptyStringSchema.nullable(),
        suburb: nonEmptyStringSchema,
        state: nonEmptyStringSchema,
        postcode: nonEmptyStringSchema,
      }),
      accessNotes: nonEmptyStringSchema.nullable(),
    })
    .optional(),
});

export type BarberBookingPage = z.infer<typeof barberBookingPageSchema>;
export type BarberBookingSummary = z.infer<typeof summarySchema>;
export type BarberBookingDetail = z.infer<typeof barberBookingDetailSchema>;
