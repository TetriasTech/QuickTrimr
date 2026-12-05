export const ADMIN_BARBER_HISTORY_SECTIONS = [
  'services',
  'reliability',
  'sessions',
  'bookings',
  'earnings',
  'payouts',
] as const;

export const BARBER_DISCOVERY_BLOCKERS = [
  'connect_incomplete',
  'no_eligible_services',
  'public_profile_incomplete',
  'barber_suspended',
  'available_now_cooldown',
  'no_live_session',
  'scheduled_area_missing',
] as const;

export const CONNECT_REQUIREMENT_CATEGORIES = [
  'identity',
  'business',
  'payout_setup',
  'terms',
  'other',
] as const;

export type ConnectRequirementCategory =
  (typeof CONNECT_REQUIREMENT_CATEGORIES)[number];
