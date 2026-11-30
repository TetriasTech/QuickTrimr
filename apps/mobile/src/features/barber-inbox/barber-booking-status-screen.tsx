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
import { focusManager, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Text } from 'react-native';

import { BarberBookingMoney } from '@/features/barber-bookings/barber-money';
import { bookingAppointment } from '@/features/bookings/booking-time';
import { PaymentCaptureNotice } from '@/features/payment-authorisation/payment-capture-notice';
import { queryKeys } from '@/lib/query/query-keys';

import {
  BarberCancellationControl,
  BarberCancellationResult,
} from './barber-cancellation-control';

import type { BarberInboxApi } from './barber-inbox-api';
import type { BarberBookingsApi } from '@/features/barber-bookings/barber-bookings-api';
import type { BarberBookingDetail } from '@quicktrimr/validation';

const subscribeAppFocus = (listener: () => void) =>
  focusManager.subscribe(listener);
const isForeground = () => focusManager.isFocused();

type Props = {
  read: BarberBookingsApi['detail'];
  watch?: BarberBookingsApi['watch'];
  cancellation?: BarberInboxApi['cancellation'];
  bookingId: string | null;
  userId: string;
  focused: boolean;
  onInbox: () => void;
};

function ClientDetails({
  client,
}: {
  client: NonNullable<BarberBookingDetail['client']>;
}) {
  const { typography } = useTheme();
  const { address } = client;
  return (
    <Card variant="outlined">
      <Text accessibilityRole="header" style={typography.headline}>
        Client and service address
      </Text>
      {client.displayName ? (
        <Text style={typography.body}>{client.displayName}</Text>
      ) : null}
      {client.phone ? (
        <Text style={typography.body}>{client.phone}</Text>
      ) : null}
      <Text style={typography.body}>
        {[address.unit, address.line1].filter(Boolean).join(', ')}
      </Text>
      <Text style={typography.body}>
        {address.suburb} {address.state} {address.postcode}
      </Text>
      {client.accessNotes ? (
        <>
          <Text style={typography.caption}>Access notes</Text>
          <Text style={typography.body}>{client.accessNotes}</Text>
        </>
      ) : null}
    </Card>
  );
}

export function BarberBookingStatusScreen(props: Props) {
  const foreground = useSyncExternalStore(
    subscribeAppFocus,
    isForeground,
    isForeground,
  );
  if (props.focused && foreground && props.bookingId)
    return (
      <ForegroundBooking
        key={props.userId + props.bookingId}
        {...props}
        bookingId={props.bookingId}
      />
    );

  return (
    <Screen edges={['right', 'bottom', 'left']} scroll>
      {props.bookingId ? (
        <LoadingState message="Checking booking status…" />
      ) : (
        <EmptyState
          message="This booking is unavailable."
          action={{ label: 'Back to requests', onPress: props.onInbox }}
        />
      )}
    </Screen>
  );
}

function ForegroundBooking({
  bookingId,
  userId,
  read,
  watch,
  cancellation,
  onInbox,
}: Omit<Props, 'bookingId' | 'focused'> & { bookingId: string }) {
  const { typography } = useTheme();
  const cache = useQueryClient();
  const [view, setView] = useState<{
    connection: 'connecting' | 'connected' | 'unavailable';
    revision: number;
  }>({ connection: watch ? 'connecting' : 'unavailable', revision: 0 });
  useEffect(() => {
    if (!watch) return;
    let watching = true;
    const stop = watch(bookingId, (event) => {
      if (watching)
        setView((previous) => ({
          connection: event === 'changed' ? previous.connection : event,
          revision: previous.revision + 1,
        }));
    });
    return () => {
      watching = false;
      stop();
    };
  }, [watch, bookingId]);

  const statusKey = queryKeys.bookings.barberStatus(
    userId,
    bookingId,
    view.revision,
  );
  const query = useQuery({
    queryKey: statusKey,
    queryFn: ({ signal }) =>
      read(bookingId, signal, view.connection === 'connected'),
    enabled: view.connection !== 'connecting',
    gcTime: 0,
    staleTime: 0,
  });
  const booking = query.data;
  const failed = query.isError || query.fetchStatus === 'paused';
  const client =
    view.connection === 'connected' &&
    query.isFetchedAfterMount &&
    !query.isFetching &&
    !failed
      ? booking?.client
      : undefined;
  const refresh = () => query.refetch().catch(() => undefined);

  return (
    <Screen edges={['right', 'bottom', 'left']} scroll>
      {failed ? (
        <ErrorState
          message="Could not check the booking status."
          onRetry={refresh}
        />
      ) : null}
      {booking === null ? (
        <EmptyState message="This booking is unavailable." />
      ) : !failed && booking === undefined ? (
        <LoadingState message="Checking booking status…" />
      ) : null}
      {booking ? (
        <Card style={{ gap: spacing.md }}>
          <StatusBadge status={booking.status} />
          <Text accessibilityRole="header" style={typography.editorial}>
            {booking.serviceName ?? 'Barber service'}
          </Text>
          <Text style={typography.body}>
            {booking.suburb ? `${booking.suburb} · ` : ''}
            {bookingAppointment(booking)}
          </Text>
          <BarberBookingMoney booking={booking} />
          {booking.captureNotice &&
          booking.status !== BOOKING_STATUS_VALUE.CANCELLED ? (
            <PaymentCaptureNotice
              outcome={booking.captureNotice}
              audience="barber"
            />
          ) : booking.status ===
            BOOKING_STATUS_VALUE.ACCEPTED_PENDING_PAYMENT ? (
            <Text style={typography.body}>
              You accepted this request. Wait for booking confirmation before
              travelling.
            </Text>
          ) : null}
        </Card>
      ) : null}
      {client ? <ClientDetails client={client} /> : null}
      {booking && watch && view.connection === 'unavailable' && !failed ? (
        <Text style={typography.caption}>
          Client details need a live connection.
        </Text>
      ) : null}
      {booking?.cancellation ? (
        <BarberCancellationResult
          receipt={booking.cancellation}
          refreshing={query.isFetching}
          onRefresh={refresh}
        />
      ) : null}
      {booking && cancellation ? (
        <BarberCancellationControl
          key={bookingId}
          api={cancellation}
          bookingId={bookingId}
          eligible={!failed && booking.actions.includes('cancel_booking')}
          onRecorded={async (receipt) => {
            await cache.cancelQueries({ queryKey: statusKey, exact: true });
            cache.setQueryData<BarberBookingDetail | null>(
              statusKey,
              (previous) => {
                if (!previous) return previous;
                const redacted: BarberBookingDetail = {
                  ...previous,
                  status: receipt.status,
                  cancellation: receipt,
                  actions: [],
                };
                delete redacted.client;
                return redacted;
              },
            );
            await Promise.all([
              cache.invalidateQueries({
                queryKey: queryKeys.bookings.barberLists(userId),
              }),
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
      {booking?.status === BOOKING_STATUS_VALUE.ACCEPTED_PENDING_PAYMENT ? (
        <Button
          label="Check status"
          loading={query.isFetching}
          onPress={refresh}
        />
      ) : null}
      <Button label="Back to requests" variant="secondary" onPress={onInbox} />
    </Screen>
  );
}
