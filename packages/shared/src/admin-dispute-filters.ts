import { DISPUTE_STATUS } from './enums/dispute-status.ts';

export const ADMIN_DISPUTE_FILTER_VALUE = {
  ACTIVE: 'active',
  ALL: 'all',
} as const;

export const ADMIN_DISPUTE_FILTERS = [
  ...Object.values(ADMIN_DISPUTE_FILTER_VALUE),
  ...DISPUTE_STATUS,
] as const;
