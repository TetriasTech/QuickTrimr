import {
  ADMIN_BARBER_HISTORY_SECTIONS,
  BARBER_DISCOVERY_BLOCKERS,
  CONNECT_REQUIREMENT_CATEGORIES,
} from '@quicktrimr/shared';
import { z } from 'zod';

import {
  availStatusSchema,
  bookingStatusSchema,
  bookingTypeSchema,
  earningStatusSchema,
  integerCentsSchema,
  nonNegativeIntegerSchema,
  payoutStatusSchema,
  postgresUuidSchema,
  reliabilityLevelSchema,
  timestampSchema,
  verificationStatusSchema,
} from '../primitives.ts';
import { requestObject } from '../request-object.ts';

import {
  adminCursorIsPaired,
  adminHistoryRowSchema,
  adminNextCursorSchema,
  optionalAdminCursor,
} from './admin-pagination.ts';

export const adminListBarbersRequestSchema = requestObject({
  search: z.string().trim().optional(),
  verification: verificationStatusSchema.optional(),
  reliability: reliabilityLevelSchema.optional(),
  ...optionalAdminCursor,
}).refine(adminCursorIsPaired, { path: ['afterId'] });
export type AdminListBarbersRequest = z.infer<
  typeof adminListBarbersRequestSchema
>;

const barberSchema = z.strictObject({
  reference: postgresUuidSchema,
  displayName: z.string().nullable(),
  joinedAt: timestampSchema,
  verificationStatus: verificationStatusSchema,
});
export const adminListBarbersResponseSchema = z.strictObject({
  rows: z.array(
    barberSchema.extend({ reliabilityLevel: reliabilityLevelSchema }),
  ),
  nextCursor: adminNextCursorSchema,
});
export type AdminListBarbersResponse = z.infer<
  typeof adminListBarbersResponseSchema
>;

export const adminReadBarberDetailRequestSchema = requestObject({
  barberId: postgresUuidSchema,
  section: z.enum(ADMIN_BARBER_HISTORY_SECTIONS).optional(),
  ...optionalAdminCursor,
}).refine(adminCursorIsPaired, { path: ['afterId'] });
export type AdminReadBarberDetailRequest = z.infer<
  typeof adminReadBarberDetailRequestSchema
>;

const requirementCategorySchema = z.enum(CONNECT_REQUIREMENT_CATEGORIES);
export const connectRequirementsSummarySchema = z.strictObject({
  actionDue: z.array(requirementCategorySchema),
  underReview: z.array(requirementCategorySchema),
});
export type ConnectRequirementsSummary = z.infer<
  typeof connectRequirementsSummarySchema
>;

const discoverabilitySchema = z.strictObject({
  blockers: z.array(z.enum(BARBER_DISCOVERY_BLOCKERS)),
  demoted: z.boolean(),
});
const summaryShape = {
  profile: barberSchema.extend({
    onboardingComplete: z.boolean(),
    bio: z.string().nullable(),
    yearsExperience: nonNegativeIntegerSchema.nullable(),
    publicArea: z.string().nullable(),
    scheduledRadiusKm: z.number().positive().nullable(),
  }),
  connect: z.strictObject({
    linked: z.boolean(),
    status: verificationStatusSchema,
    chargesEnabled: z.boolean(),
    payoutsEnabled: z.boolean(),
    requirements: connectRequirementsSummarySchema.nullable(),
    requirementsCheckedAt: timestampSchema.nullable(),
  }),
  standing: z.strictObject({
    level: reliabilityLevelSchema,
    automaticLevel: reliabilityLevelSchema.nullable(),
    overrideLevel: reliabilityLevelSchema.nullable(),
    overrideUntil: timestampSchema.nullable(),
    offenceCount: nonNegativeIntegerSchema.nullable(),
    cooldownUntil: timestampSchema.nullable(),
    reviewEligible: z.boolean().nullable(),
    recoveryEligibleAt: timestampSchema.nullable(),
    nextChangeAt: timestampSchema.nullable(),
    requiresHumanReinstatement: z.boolean(),
  }),
  discoverability: z.strictObject({
    availableNow: discoverabilitySchema,
    scheduled: discoverabilitySchema,
  }),
  nextCursor: adminNextCursorSchema,
};

function historySection<
  Section extends (typeof ADMIN_BARBER_HISTORY_SECTIONS)[number],
  Row extends z.ZodType,
>(section: Section, row: Row) {
  return z.strictObject({
    ...summaryShape,
    section: z.literal(section),
    rows: z.array(row),
  });
}

const recordedPolicy = z.strictObject({
  windowDays: nonNegativeIntegerSchema.nullable(),
  resetDays: nonNegativeIntegerSchema.nullable(),
  cooldownMinutes: nonNegativeIntegerSchema.nullable(),
  thresholds: z.strictObject({
    watch: nonNegativeIntegerSchema.nullable(),
    limited: nonNegativeIntegerSchema.nullable(),
    restricted: nonNegativeIntegerSchema.nullable(),
    suspensionReview: nonNegativeIntegerSchema.nullable(),
  }),
  searchPenalty: z.literal('after_non_restricted').nullable(),
});

export const adminReadBarberDetailResponseSchema = z.discriminatedUnion(
  'section',
  [
    historySection(
      'services',
      adminHistoryRowSchema.extend({
        name: z.string().nullable(),
        priceCents: integerCentsSchema,
        archived: z.boolean(),
      }),
    ),
    historySection(
      'reliability',
      adminHistoryRowSchema.extend({
        offence: z.boolean(),
        bookingReference: postgresUuidSchema.nullable(),
        correctionReference: postgresUuidSchema.nullable(),
        actorReference: postgresUuidSchema.nullable(),
        reason: z.string().nullable(),
        previousLevel: reliabilityLevelSchema.nullable(),
        resultingLevel: reliabilityLevelSchema.nullable(),
        overrideLevel: reliabilityLevelSchema.nullable(),
        possibleCooldownUntil: timestampSchema.nullable(),
        policy: recordedPolicy.nullable(),
      }),
    ),
    historySection(
      'sessions',
      adminHistoryRowSchema.extend({
        status: availStatusSchema,
        availableUntil: timestampSchema.nullable(),
      }),
    ),
    historySection(
      'bookings',
      adminHistoryRowSchema.extend({
        status: bookingStatusSchema,
        type: bookingTypeSchema,
      }),
    ),
    historySection(
      'earnings',
      adminHistoryRowSchema.extend({
        status: earningStatusSchema,
        netCents: integerCentsSchema,
      }),
    ),
    historySection(
      'payouts',
      adminHistoryRowSchema.extend({
        status: payoutStatusSchema,
        netCents: integerCentsSchema,
      }),
    ),
  ],
);
export type AdminReadBarberDetailResponse = z.infer<
  typeof adminReadBarberDetailResponseSchema
>;
