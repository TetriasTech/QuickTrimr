import { reviewStars } from '@quicktrimr/shared';
import { z } from 'zod';

import {
  nonNegativeIntegerSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';

import { updateReviewAdminVisibilityRequestSchema } from './admin.ts';
import { starRatingSchema } from './reviews.ts';

const visibilityFilters = ['visible', 'hidden'] as const;
export const adminReviewQuery = z
  .strictObject({
    barberId: postgresUuidSchema.optional(),
    clientId: postgresUuidSchema.optional(),
    rating: z.string().transform(Number).pipe(starRatingSchema).optional(),
    visibility: z.enum(visibilityFilters).optional(),
    before: timestampSchema.optional(),
    beforeId: postgresUuidSchema.optional(),
  })
  .refine(
    (query) => (query.before === undefined) === (query.beforeId === undefined),
  );

const reviewRow = z.strictObject({
  id: postgresUuidSchema,
  barberId: postgresUuidSchema,
  clientId: postgresUuidSchema,
  bookingId: postgresUuidSchema,
  rating: starRatingSchema,
  text: z.string().nullable(),
  visible: z.boolean(),
  createdAt: timestampSchema,
});
export const adminReviewDirectorySchema = z.strictObject({
  rows: z.array(reviewRow),
  nextCursor: z
    .strictObject({
      createdAt: timestampSchema,
      id: postgresUuidSchema,
    })
    .nullable(),
});
const aggregate = z
  .strictObject({
    count: nonNegativeIntegerSchema,
    rating: z.number().min(reviewStars.min).max(reviewStars.max).nullable(),
  })
  .refine(({ count, rating }) => (count === 0) === (rating === null));
export const adminReviewImpactSchema = z.strictObject({
  reviewId: postgresUuidSchema,
  visible: z.boolean(),
  before: aggregate,
  after: aggregate,
});
export const adminReviewPreviewSchema = adminReviewImpactSchema.extend({
  review: reviewRow,
});
export const adminReviewConfirmationSchema = z.strictObject({
  request: updateReviewAdminVisibilityRequestSchema,
  expected: adminReviewImpactSchema,
});
export type AdminReviewImpact = z.infer<typeof adminReviewImpactSchema>;
