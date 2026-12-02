import {
  CLIENT_DISPUTE_REASONS,
  clientDisputeDescriptionLength,
} from '@quicktrimr/shared';
import { z } from 'zod';

import { disputeStatusSchema, postgresUuidSchema } from '../primitives.ts';

export const clientDisputeFormSchema = z.strictObject({
  reasonCategory: z.enum(CLIENT_DISPUTE_REASONS, {
    error: 'Choose a reason for your report.',
  }),
  description: z
    .string()
    .trim()
    .min(clientDisputeDescriptionLength.min, 'Describe what happened.')
    .refine(
      (text) => Array.from(text).length <= clientDisputeDescriptionLength.max,
      `Use ${clientDisputeDescriptionLength.max.toLocaleString('en-AU')} characters or fewer.`,
    ),
});

export const clientDisputeReceiptSchema = z.strictObject({
  id: postgresUuidSchema,
  status: disputeStatusSchema,
});
