import { BOOKING_STATUS_VALUE } from '@quicktrimr/shared';
import { focusManager, useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { queryKeys } from '@/lib/query/query-keys';

import type { ClientBookingsApi } from './client-bookings-api';
import type { ClientBookingDetail } from '@quicktrimr/validation';

const subscribeForeground = (listener: () => void) =>
  focusManager.subscribe(listener);
const isForeground = () => focusManager.isFocused();

export type ObservedClientBooking = ClientBookingDetail & {
  observedAt: number;
};

export function useClientBookingDetail(
  api: ClientBookingsApi,
  userId: string,
  bookingId: string,
  focused: boolean,
) {
  const foreground = useSyncExternalStore(
    subscribeForeground,
    isForeground,
    isForeground,
  );
  const active = foreground && focused;
  const queryKey = queryKeys.bookings.clientDetail(userId, bookingId);
  const query = useQuery({
    queryKey,
    queryFn: async ({ signal }) => {
      const booking = await api.detail(bookingId, signal);
      return booking && { ...booking, observedAt: performance.now() };
    },
    enabled: active,
    staleTime: 0,
  });
  const booking = query.data;
  const failed = query.isError || query.fetchStatus === 'paused';
  const live = active && query.isFetchedAfterMount && !failed;
  const watchStatus =
    live &&
    booking &&
    (booking.completion !== undefined ||
      booking.status === BOOKING_STATUS_VALUE.PAID_CONFIRMED ||
      booking.status === BOOKING_STATUS_VALUE.ON_THE_WAY ||
      booking.status === BOOKING_STATUS_VALUE.ARRIVED);
  const { refetch } = query;
  const refresh = useCallback(() => {
    refetch().catch(() => undefined);
  }, [refetch]);
  useEffect(() => {
    if (watchStatus) return api.watchStatus(bookingId, refresh);
  }, [api, bookingId, refresh, watchStatus]);

  return { query, queryKey, active, booking, failed, live, refresh };
}
