import { z } from 'zod';

import {
  nonNegativeIntegerSchema,
  postgresUuidSchema,
  timestampSchema,
} from '../primitives.ts';

import {
  createServiceCategoryResponseSchema,
  serviceCategoryAuditValueSchema,
} from './catalogue.ts';

const archiveFilters = ['current', 'archived'] as const;
export const adminCategoryListQuery = z.strictObject({
  status: z.enum(archiveFilters).optional(),
  after: postgresUuidSchema.optional(),
});
export const adminCategoryDetailQuery = z.strictObject({
  id: postgresUuidSchema,
  after: postgresUuidSchema.optional(),
});
export const adminCategoryListSchema = z.strictObject({
  rows: z.array(createServiceCategoryResponseSchema),
  nextCursor: postgresUuidSchema.nullable(),
});
const categoryActions = [
  'service_category.initialized',
  'service_category.created',
  'service_category.updated',
  'service_category.archived',
] as const;
export const adminCategoryDetailSchema = z.strictObject({
  category: createServiceCategoryResponseSchema,
  events: z.array(
    z.strictObject({
      id: postgresUuidSchema,
      createdAt: timestampSchema,
      actorId: postgresUuidSchema.nullable(),
      action: z.enum(categoryActions),
      before: serviceCategoryAuditValueSchema.nullable(),
      after: serviceCategoryAuditValueSchema.nullable(),
    }),
  ),
  nextCursor: postgresUuidSchema.nullable(),
});
export const adminCategoryImpactSchema = z.strictObject({
  affectedCount: nonNegativeIntegerSchema,
});

export type AdminCategoryDetails = z.infer<typeof adminCategoryDetailSchema>;
