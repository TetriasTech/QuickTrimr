import type { BookingType } from '@quicktrimr/shared';
import type {
  ClientBookingSegment,
  CreateBookingRequestRequest,
} from '@quicktrimr/validation';

export type DiscoveryKeyFilters = Readonly<
  Record<string, boolean | number | string | null | readonly string[]>
>;

const rootKeys = {
  bookings: ['bookings'],
  bookingRequests: ['booking-requests'],
  discovery: ['discovery'],
  platformConfig: ['platform-config'],
} as const;

function stableFilters(filters: DiscoveryKeyFilters): DiscoveryKeyFilters {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(filters)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, value]) => [
          key,
          Array.isArray(value) ? Object.freeze([...value]) : value,
        ]),
    ),
  );
}

/**
 * Every server-state query key starts here. Feature code imports a named factory
 * instead of assembling arrays that can drift away from mutation invalidation.
 */
export const queryKeys = {
  earnings: {
    history: (userId: string) => ['earnings', userId, 'history'] as const,
    payouts: (userId: string, cursor: string | null) =>
      ['earnings', userId, 'payouts', cursor] as const,
  },
  availability: {
    state: (userId: string) => ['availability', userId, 'state'] as const,
    reliabilityNotice: (userId: string) =>
      ['availability', userId, 'reliability-notice'] as const,
  },
  publicProfiles: {
    forClient: (userId: string) => ['public-profiles', userId] as const,
    detail: (userId: string, barberId: string) =>
      ['public-profiles', userId, barberId.toLowerCase()] as const,
    gallery: (userId: string, ownerId: string) =>
      ['public-profiles', userId, ownerId.toLowerCase(), 'gallery'] as const,
    reviews: (userId: string, barberId: string, cursor?: string | null) =>
      [
        'public-profiles',
        userId,
        barberId.toLowerCase(),
        'reviews',
        ...(cursor === undefined ? [] : [cursor]),
      ] as const,
  },
  session: {
    profile: (userId: string | null) => ['session', 'profile', userId] as const,
  },
  onboarding: {
    barberSetup: (userId: string) =>
      ['onboarding', 'barber-setup', userId] as const,
    barberServices: (userId: string) =>
      ['onboarding', 'barber-services', userId] as const,
    connectStatus: (userId: string) =>
      ['onboarding', 'connect-status', userId] as const,
    clientProfile: (userId: string) =>
      ['onboarding', 'client-profile', userId] as const,
    barberProfile: (userId: string) =>
      ['onboarding', 'barber-profile', userId] as const,
    barberAreaLookup: (userId: string, query: string) =>
      ['onboarding', 'barber-area-lookup', userId, query] as const,
  },
  addresses: {
    list: (userId: string) => ['addresses', userId, 'list'] as const,
    search: (userId: string, query: string) =>
      ['addresses', userId, 'search', query] as const,
  },
  bookings: {
    reviewPublication: (userId: string, bookingId: string) =>
      ['bookings', userId, 'review-publication', bookingId] as const,
    all: rootKeys.bookings,
    clientUpdates: (userId: string) =>
      [...rootKeys.bookings, userId, 'client-updates'] as const,
    clientLists: (userId: string) =>
      [...rootKeys.bookings, userId, 'client-list'] as const,
    clientList: (userId: string, segment: ClientBookingSegment) =>
      [...rootKeys.bookings, userId, 'client-list', segment] as const,
    clientDetail: (userId: string, bookingId: string) =>
      [...rootKeys.bookings, userId, 'client-detail', bookingId] as const,
    clientDispute: (userId: string, bookingId: string) =>
      [...rootKeys.bookings, userId, 'client-dispute', bookingId] as const,
    barberLists: (userId: string) =>
      [...rootKeys.bookings, userId, 'barber-list'] as const,
    barberList: (userId: string, segment: ClientBookingSegment) =>
      [...rootKeys.bookings, userId, 'barber-list', segment] as const,
    barberStatus: (userId: string, bookingId: string, revision = 0) =>
      [
        ...rootKeys.bookings,
        userId,
        'barber-status',
        bookingId,
        revision,
      ] as const,
    lists: () => [...rootKeys.bookings, 'list'] as const,
    detail: (bookingId: string) =>
      [...rootKeys.bookings, 'detail', bookingId] as const,
    eta: (bookingId: string) =>
      [...rootKeys.bookings, 'detail', bookingId, 'eta'] as const,
  },
  bookingRequests: {
    all: rootKeys.bookingRequests,
    barberInbox: (userId: string) =>
      [...rootKeys.bookingRequests, userId, 'inbox'] as const,
    detail: (requestId: string) =>
      [...rootKeys.bookingRequests, 'detail', requestId] as const,
    review: (userId: string, input: CreateBookingRequestRequest) =>
      [
        ...rootKeys.bookingRequests,
        userId,
        'review',
        input.bookingType,
        input.barberId,
        input.serviceCategoryId,
        input.clientAddressId,
        input.scheduledFor ?? null,
      ] as const,
    status: (
      userId: string,
      requestId: string | null,
      activeAvailableNow: boolean,
    ) =>
      [
        ...rootKeys.bookingRequests,
        userId,
        'status',
        requestId,
        activeAvailableNow,
      ] as const,
  },
  discovery: {
    all: rootKeys.discovery,
    homeForClient: (userId: string) =>
      [...rootKeys.discovery, 'home', userId] as const,
    home: (
      userId: string,
      filters: {
        addressId: string | null;
        categoryId: string | null;
        bookingType: BookingType | null;
        search: string;
      },
    ) => [...rootKeys.discovery, 'home', userId, filters] as const,
    inputs: (userId: string, addressId: string | null) =>
      ['discovery-inputs', userId, addressId] as const,
    categories: (userId: string) => ['discovery-categories', userId] as const,
    results: (filters: DiscoveryKeyFilters) =>
      [...rootKeys.discovery, 'results', stableFilters(filters)] as const,
  },
  platformConfig: {
    all: rootKeys.platformConfig,
    scheduling: () => [...rootKeys.platformConfig, 'scheduling'] as const,
  },
} as const;
