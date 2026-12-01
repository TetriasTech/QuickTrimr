import { BOOKING_STATUS_VALUE } from '@quicktrimr/shared';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  StatusBadge,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';
import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { Text, View } from 'react-native';

import {
  BookingCancellationReceipt,
  ClientCancellationControl,
} from '@/features/booking-requests/cancellation-control';
import { ArrivalEstimate } from '@/features/bookings/arrival-estimate';
import { bookingAppointment } from '@/features/bookings/booking-time';
import { queryKeys } from '@/lib/query/query-keys';

import {
  bookingNextStep,
  bookingPaymentLabel,
  bookingRequestDate,
} from './booking-presentation';
import { ClientBookingEta } from './client-booking-eta';

import type { ClientBookingsApi } from './client-bookings-api';
import type { ClientCancellationApi } from '@/features/booking-requests/booking-request-api';
import type {
  CancelBookingReceipt,
  ClientBookingDetail,
} from '@quicktrimr/validation';

const subscribeForeground = (listener: () => void) =>
  focusManager.subscribe(listener);
const isForeground = () => focusManager.isFocused();

export function ClientBookingDetailScreen({
  api,
  cancellationApi,
  userId,
  bookingId,
  focused,
  onRecovery,
}: {
  api: ClientBookingsApi;
  cancellationApi: ClientCancellationApi;
  userId: string;
  bookingId: string;
  focused: boolean;
  onRecovery?: (requestId: string) => void;
}) {
  const { typography } = useTheme();
  const cache = useQueryClient();
  const queryKey = queryKeys.bookings.clientDetail(userId, bookingId);
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => api.detail(bookingId, signal),
    enabled: focused,
    staleTime: 0,
  });
  const booking = query.data;
  const failed = query.isError || query.fetchStatus === 'paused';
  const foreground = useSyncExternalStore(
    subscribeForeground,
    isForeground,
    isForeground,
  );
  const onTheWay = booking?.status === BOOKING_STATUS_VALUE.ON_THE_WAY;
  const live = focused && foreground && query.isFetchedAfterMount && !failed;
  const watchStatus =
    live &&
    (onTheWay || booking?.status === BOOKING_STATUS_VALUE.PAID_CONFIRMED);
  const { refetch } = query;
  const refreshStatus = useCallback(() => {
    refetch().catch(() => undefined);
  }, [refetch]);
  useEffect(() => {
    if (watchStatus) return api.watchStatus(bookingId, refreshStatus);
  }, [api, bookingId, refreshStatus, watchStatus]);

  const refresh = () => {
    query.refetch().catch(() => undefined);
  };

  async function recorded(receipt?: CancelBookingReceipt) {
    if (!receipt || receipt.bookingId !== bookingId) return;
    await cache.cancelQueries({ queryKey });
    cache.setQueryData<ClientBookingDetail | null>(queryKey, (previous) =>
      previous
        ? {
            ...previous,
            status: receipt.status,
            cancellation: receipt,
            actions: [],
          }
        : previous,
    );
    await Promise.all([
      cache.invalidateQueries({
        queryKey: queryKeys.bookings.clientLists(userId),
      }),
      cache.invalidateQueries({ queryKey: queryKeys.bookingRequests.all }),
      query.refetch(),
    ]);
  }

  return (
    <Screen edges={['right', 'bottom', 'left']} scroll>
      {failed ? (
        <ErrorState message="Could not check this booking." onRetry={refresh} />
      ) : null}
      {booking === undefined && !failed ? (
        <LoadingState message="Loading booking…" />
      ) : null}
      {booking === null ? (
        <EmptyState message="This booking is unavailable." />
      ) : null}
      {booking ? (
        <>
          <Card style={{ gap: spacing.md }}>
            <StatusBadge status={booking.status} />
            <Text accessibilityRole="header" style={typography.editorial}>
              {booking.serviceName ?? 'Barber service'}
            </Text>
            <Text style={typography.body}>
              {booking.barberName ?? 'Barber details unavailable'}
            </Text>
            <Text style={typography.body}>
              {bookingNextStep(booking, !!onRecovery && !failed)}
            </Text>
          </Card>
          {onTheWay ? (
            live ? (
              <ClientBookingEta bookingId={bookingId} watch={api.watchEta} />
            ) : (
              <ArrivalEstimate estimate={null} />
            )
          ) : null}
          <Card variant="outlined">
            <View>
              <Text style={typography.caption}>Service address</Text>
              <Text style={typography.body}>
                {booking.serviceAddress ?? 'Service address unavailable'}
              </Text>
            </View>
            <View>
              <Text style={typography.caption}>
                {booking.bookingType === 'scheduled'
                  ? 'Appointment'
                  : 'Requested at'}
              </Text>
              <Text style={typography.body}>
                {booking.bookingType === 'scheduled'
                  ? bookingAppointment(booking)
                  : bookingRequestDate(booking)}
              </Text>
            </View>
          </Card>
          <Card variant="outlined">
            <Text accessibilityRole="header" style={typography.headline}>
              Payment
            </Text>
            <Text style={typography.caption}>Service price</Text>
            <Text style={typography.price}>
              {formatAudCents(booking.servicePriceCents)}
            </Text>
            <Text style={typography.body}>{bookingPaymentLabel(booking)}</Text>
          </Card>
          {booking.cancellation ? (
            <BookingCancellationReceipt
              receipt={booking.cancellation}
              fetching={query.isFetching}
              onRefresh={refresh}
            />
          ) : null}
          {booking.status === 'accepted_pending_payment' ? (
            <Button
              label="Check payment status"
              variant="secondary"
              loading={query.isFetching}
              onPress={refresh}
            />
          ) : null}
          {booking.actions.includes('retry_payment') &&
          onRecovery &&
          !failed ? (
            <Button
              label="Retry payment"
              onPress={() => onRecovery(booking.requestId)}
            />
          ) : null}
          <ClientCancellationControl
            key={booking.id}
            api={cancellationApi}
            target={
              booking.actions.includes('cancel_booking') && !failed
                ? { kind: 'booking', id: booking.id }
                : null
            }
            onRecorded={(receipt) => {
              recorded(receipt).catch(refresh);
            }}
            onRefresh={refresh}
          />
        </>
      ) : null}
    </Screen>
  );
}
