export const DOMAIN_PACKAGE_NAME = '@quicktrimr/domain' as const;
export {
  parseAudPrice,
  audPriceText,
  servicePriceFits,
} from './service-price.ts';

export {
  connectVerificationStatus,
  type ConnectVerificationInput,
} from './connect-verification.ts';
export { bookingEligibility, availableNowBoundsFit } from './availability.ts';
export {
  availabilityTransition,
  availabilityWorkerHealth,
  type AvailabilityEvent,
} from './availability-transition.ts';
export {
  discoveryBounds,
  discoveryRadiusIssue,
  discoveryDistanceBand,
  compareDiscoveryKeys,
  type DiscoveryConfig,
  type DiscoverySortKey,
} from './discovery.ts';

export {
  schedulingWindow,
  scheduledTimeIssue,
  scheduledLeadGuidance,
  type SchedulingConfig,
} from './scheduling.ts';
export { discoveryMapAreas, type DiscoveryMapArea } from './discovery-map.ts';
export { requestSnapshot, type RequestPolicy } from './request-snapshot.ts';
export { requestDeadlineReached } from './request-deadline.ts';
export { bookingReviewEligibility } from './booking-review.ts';
export { paymentRecoveryDeadline } from './payment-recovery.ts';
export { routeDurationMinutes } from './route-duration.ts';
export {
  bookingCancellationAllocation,
  bookingCancellationQuote,
} from './booking-cancellation.ts';
export {
  cancellationRefundCents,
  earningAllocation,
} from './earning-allocation.ts';
export { nextPayoutStep, type PayoutOperation } from './payout-attempt.ts';

export {
  automaticReliability,
  correctedReliabilityCooldown,
  offenceCooldownDeadline,
} from './barber-reliability.ts';
export type {
  ReliabilityOffence,
  ReliabilityPolicy,
} from './barber-reliability.ts';
