export const QUICKTRIMR_PRODUCT = 'QuickTrimr' as const;

export {
  barberPhotoLimits,
  barberServiceRadiusKm,
  barberServicePhotoBucket,
  barberServicePhotoPath,
} from './barber-profile-config.ts';

export type WorkspaceIdentity = {
  readonly product: typeof QUICKTRIMR_PRODUCT;
  readonly surface: 'mobile' | 'admin' | 'function';
};

export { AVAIL_STATUS, AVAIL_STATUS_VALUE } from './enums/avail-status.ts';
export type { AvailStatus } from './enums/avail-status.ts';
export {
  BOOKING_STATUS,
  BOOKING_STATUS_VALUE,
} from './enums/booking-status.ts';
export type { BookingStatus } from './enums/booking-status.ts';
export { BOOKING_TYPE, BOOKING_TYPE_VALUE } from './enums/booking-type.ts';
export type { BookingType } from './enums/booking-type.ts';
export { CANCELLATION_REFUND_STATUS_VALUE } from './enums/cancellation-refund-status.ts';
export {
  DISPUTE_STATUS,
  DISPUTE_STATUS_VALUE,
} from './enums/dispute-status.ts';
export type { DisputeStatus } from './enums/dispute-status.ts';
export {
  EARNING_STATUS,
  EARNING_STATUS_VALUE,
} from './enums/earning-status.ts';
export type { EarningStatus } from './enums/earning-status.ts';
export {
  PAYMENT_STATUS,
  PAYMENT_STATUS_VALUE,
} from './enums/payment-status.ts';
export type { PaymentStatus } from './enums/payment-status.ts';
export { PAYOUT_STATUS } from './enums/payout-status.ts';
export type { PayoutStatus } from './enums/payout-status.ts';
export { RELIABILITY_LEVEL } from './enums/reliability-level.ts';
export type { ReliabilityLevel } from './enums/reliability-level.ts';
export {
  REQUEST_STATUS,
  REQUEST_STATUS_VALUE,
} from './enums/request-status.ts';
export type { RequestStatus } from './enums/request-status.ts';
export { SHARED_ENUMS } from './enums/registry.ts';
export type { SharedEnumId } from './enums/registry.ts';
export { USER_ROLE, USER_ROLE_VALUE } from './enums/user-role.ts';
export type { UserRole } from './enums/user-role.ts';
export { VERIFICATION_STATUS } from './enums/verification-status.ts';
export type { VerificationStatus } from './enums/verification-status.ts';
export { toIntegerCents } from './integer-cents.ts';
export type { IntegerCents } from './integer-cents.ts';
export { LOCATION_SOURCE, LOCATION_SOURCE_VALUE } from './location-source.ts';
export { REQUEST_DECLINE_REASONS } from './request-decline-reason.ts';
export type { LocationSource } from './location-source.ts';
export { assertPostgresEnumValuesMatch } from './postgres-enum-parity.ts';
export { CLIENT_BOOKING_SEGMENTS } from './client-booking-segments.ts';
export { ADMIN_OVERVIEW_ATTENTION_KINDS } from './admin-overview-attention-kinds.ts';
export {
  barberGalleryMaxPhotos,
  reviewMaxPhotos,
  reviewStars,
  reviewTextMaxChars,
} from './review-config.ts';
export {
  CLIENT_DISPUTE_REASONS,
  clientDisputeDescriptionLength,
} from './client-dispute-form-config.ts';

export { developmentPrivacyNoticeVersion } from './privacy-notice.ts';
export { developmentSignupTermsVersion } from './signup-terms.ts';
export * from './admin-client-reads.ts';
export * from './admin-barber-reads.ts';
export * from './admin-booking-reads.ts';
export {
  ADMIN_DISPUTE_FILTER_VALUE,
  ADMIN_DISPUTE_FILTERS,
} from './admin-dispute-filters.ts';
export { ADMIN_REFUND_OPERATION_STATE } from './admin-refund-states.ts';

export const BOOKING_PUSH_CHANNEL = 'booking-updates';
export const BOOKING_REQUEST_RECEIVED_SIGNAL = 'booking_request_received';

export {
  monitoringBuild,
  monitoringIdentity,
  scrubMonitoringError,
} from './error-monitoring.ts';
