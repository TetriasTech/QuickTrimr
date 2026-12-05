import { z } from 'zod';

import { postgresUuidSchema, timestampSchema } from '../primitives.ts';

export const optionalAdminCursor = {
  afterAt: timestampSchema.optional(),
  afterId: postgresUuidSchema.optional(),
};

export function adminCursorIsPaired(value: {
  afterAt?: string | undefined;
  afterId?: string | undefined;
}) {
  return (value.afterAt === undefined) === (value.afterId === undefined);
}

export const adminNextCursorSchema = z
  .strictObject({
    createdAt: timestampSchema,
    reference: postgresUuidSchema,
  })
  .nullable();

export const adminHistoryRowSchema = z.strictObject({
  reference: postgresUuidSchema,
  createdAt: timestampSchema,
});
