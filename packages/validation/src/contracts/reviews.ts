import { reviewStars, reviewTextMaxChars } from '@quicktrimr/shared';
import { z } from 'zod';

import { nonNegativeIntegerSchema, postgresUuidSchema } from '../primitives.ts';
import { requestObject } from '../request-object.ts';

export const starRatingSchema = z
  .number()
  .min(reviewStars.min)
  .max(reviewStars.max)
  .multipleOf(reviewStars.step);

export const createReviewRequestSchema = requestObject({
  bookingId: postgresUuidSchema,
  rating: starRatingSchema,
  publishAuthor: z.boolean().optional(),
  text: z
    .string()
    .trim()
    .min(1, 'Enter review text or leave it out.')
    .refine((value) => !value.includes('\u0000'), 'Remove invalid characters.')
    .refine(
      (value) => Array.from(value).length <= reviewTextMaxChars,
      `Use ${reviewTextMaxChars} characters or fewer.`,
    )
    .optional(),
});
export type CreateReviewRequest = z.infer<typeof createReviewRequestSchema>;

export const createReviewResponseSchema = z.strictObject({
  reviewId: postgresUuidSchema,
  rating: starRatingSchema,
  barberRating: z.number().min(reviewStars.min).max(reviewStars.max),
  barberRatingCount: nonNegativeIntegerSchema.positive(),
});
export type CreateReviewResponse = z.infer<typeof createReviewResponseSchema>;

export const savedReviewSchema = z.strictObject({
  id: postgresUuidSchema,
  rating: starRatingSchema,
  text: z.string().nullable(),
});

export const reviewPublicationSchema = z.boolean();
export const reviewPublicationResponseSchema = z.strictObject({
  published: reviewPublicationSchema,
});
