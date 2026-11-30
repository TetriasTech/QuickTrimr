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
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { Text } from 'react-native';

import { canReviewBookingCancellation } from '@/features/booking-requests/cancellable-booking';
import { PaymentCaptureNotice } from '@/features/payment-authorisation/payment-capture-notice';
import { queryKeys } from '@/lib/query/query-keys';

import {
  BarberCancellationControl,
  BarberCancellationResult,
} from './barber-cancellation-control';

import type { BarberInboxApi } from './barber-inbox-api';

export function BarberBookingStatusScreen({
  read,
  cancellation,
  bookingId,
  userId,
  focused,
  onInbox,
}: {
  read: BarberInboxApi['readBookingStatus'];
  cancellation?: BarberInboxApi['cancellation'];
  bookingId: string | null;
  userId: string;
  focused: boolean;
  onInbox: () => void;
}) {
  const { typography } = useTheme();
  const cache = useQueryClient();
  const statusKey = queryKeys.bookings.barberStatus(userId, bookingId ?? '');
  const query = useQuery({
    queryKey: statusKey,
    queryFn: bookingId ? ({ signal }) => read(bookingId, signal) : skipToken,
    enabled: focused && bookingId !== null,
  });
  const unavailable = !bookingId || query.data === null;
  const failed = query.isError || query.fetchStatus === 'paused';
  const refresh = () => query.refetch().catch(() => undefined);
  return (
    <Screen edges={['right', 'bottom', 'left']} scroll>
      {failed ? (
        <ErrorState
          message="Could not check the booking status."
          onRetry={() => query.refetch().catch(() => undefined)}
        />
      ) : null}
      {unavailable ? (
        <EmptyState message="This booking is unavailable." />
      ) : !failed && query.data === undefined ? (
        <LoadingState message="Checking booking status…" />
      ) : null}
      {query.data ? (
        <Card style={{ gap: spacing.md }}>
          <StatusBadge status={query.data.status} />
          {query.data.captureNotice &&
          query.data.status !== BOOKING_STATUS_VALUE.CANCELLED ? (
            <PaymentCaptureNotice
              outcome={query.data.captureNotice}
              audience="barber"
            />
          ) : query.data.status ===
            BOOKING_STATUS_VALUE.ACCEPTED_PENDING_PAYMENT ? (
            <Text style={typography.body}>
              You accepted this request. Wait for booking confirmation before
              travelling.
            </Text>
          ) : null}
          <Text style={typography.caption}>Booking reference</Text>
          <Text selectable style={typography.body}>
            {query.data.id}
          </Text>
        </Card>
      ) : null}
      {query.data?.cancellation ? (
        <BarberCancellationResult
          receipt={query.data.cancellation}
          refreshing={query.isFetching}
          onRefresh={refresh}
        />
      ) : null}
      {cancellation && bookingId && query.data ? (
        <BarberCancellationControl
          key={bookingId}
          api={cancellation}
          bookingId={bookingId}
          eligible={!failed && canReviewBookingCancellation(query.data.status)}
          onRecorded={async (receipt) => {
            await cache.cancelQueries({ queryKey: statusKey, exact: true });
            cache.setQueryData(statusKey, {
              id: receipt.bookingId,
              status: receipt.status,
              cancellation: receipt,
            });
            await Promise.all([
              cache.invalidateQueries({
                queryKey: queryKeys.availability.state(userId),
              }),
              cache.invalidateQueries({
                queryKey: queryKeys.bookingRequests.barberInbox(userId),
              }),
            ]);
          }}
          onRefresh={refresh}
        />
      ) : null}
      {query.data?.status === BOOKING_STATUS_VALUE.ACCEPTED_PENDING_PAYMENT ? (
        <Button
          label="Check status"
          loading={query.isFetching}
          onPress={() => query.refetch().catch(() => undefined)}
        />
      ) : null}
      <Button label="Back to requests" variant="secondary" onPress={onInbox} />
    </Screen>
  );
}
