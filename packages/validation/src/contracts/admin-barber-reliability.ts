import { z } from 'zod';

import {
  nonNegativeIntegerSchema,
  postgresUuidSchema,
  reliabilityLevelSchema,
  timestampSchema,
} from '../primitives.ts';

export const adminBarberReliabilityContextSchema = z.strictObject({
  windowDays: nonNegativeIntegerSchema.positive(),
  suspensionThreshold: nonNegativeIntegerSchema.positive(),
  acceptedAvailableNow: nonNegativeIntegerSchema,
  acceptedScheduled: nonNegativeIntegerSchema,
  level: reliabilityLevelSchema,
  automaticLevel: reliabilityLevelSchema,
  suspensionReview: z.boolean(),
  correction: z
    .discriminatedUnion('eligible', [
      z.strictObject({ eligible: z.literal(false) }),
      z.strictObject({
        eligible: z.literal(true),
        level: reliabilityLevelSchema,
        cooldownUntil: timestampSchema.nullable(),
      }),
    ])
    .nullable(),
});
export const barberReliabilityNoticeSchema = z
  .strictObject({
    eventId: postgresUuidSchema,
    occurredAt: timestampSchema,
    previousLevel: reliabilityLevelSchema,
    level: reliabilityLevelSchema,
    previousCooldownUntil: timestampSchema.nullable(),
    cooldownUntil: timestampSchema.nullable(),
  })
  .nullable();

export type AdminBarberReliabilityContext = z.infer<
  typeof adminBarberReliabilityContextSchema
>;
