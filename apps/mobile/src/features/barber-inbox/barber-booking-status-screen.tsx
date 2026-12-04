import { BOOKING_STATUS_VALUE } from '@quicktrimr/shared';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  StatusBadge,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import {
  focusManager,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import * as Linking from 'expo-linking';
import * as Location from 'expo-location';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Text } from 'react-native';

import { BarberEtaCard } from '@/features/barber-bookings/barber-eta-card';
import { BarberBookingMoney } from '@/features/barber-bookings/barber-money';
import {
  bookingAppointment,
  formatBookingTime,
} from '@/features/bookings/booking-time';
import { PaymentCaptureNotice } from '@/features/payment-authorisation/payment-capture-notice';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { queryKeys } from '@/lib/query/query-keys';

import {
  BarberCancellationControl,
  BarberCancellationResult,
} from './barber-cancellation-control';

import type { BarberInboxApi } from './barber-inbox-api';
import type {
  BarberBookingsApi,
  BarberTravelAction,
} from '@/features/barber-bookings/barber-bookings-api';
import type { BarberBookingDetail } from '@quicktrimr/validation';

const subscribeAppFocus = (listener: () => void) =>
  focusManager.subscribe(listener);
const isForeground = () => focusManager.isFocused();

type EtaPermission = 'pending' | 'granted' | 'denied' | null;

type Props = {
  read: BarberBookingsApi['detail'];
  watch?: BarberBookingsApi['watch'];
  travel?: BarberBookingsApi['travel'];
  complete?: BarberBookingsApi['complete'];
  eta?: BarberBookingsApi['eta'];
  cancellation?: BarberInboxApi['cancellation'];
  bookingId: string | null;
  userId: string;
  focused: boolean;
  onInbox: () => void;
};

function ClientDetails({
  client,
  onDirections,
  opening,
}: {
  client: NonNullable<BarberBookingDetail['client']>;
  onDirections: () => void;
  opening: boolean;
}) {
  const { typography } = useTheme();
  const { address } = client;
  return (
    <Card variant="outlined">
      <Text accessibilityRole="header" style={typography.headline}>
        Customer and service address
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
      <Button
        label="Directions"
        variant="secondary"
        loading={opening}
        onPress={onDirections}
      />
    </Card>
  );
}

export function BarberBookingStatusScreen(props: Props) {
  return (
    <BookingFocusScope
      key={JSON.stringify([props.userId, props.bookingId, props.focused])}
      {...props}
    />
  );
}

function BookingFocusScope(props: Props) {
  const foreground = useSyncExternalStore(
    subscribeAppFocus,
    isForeground,
    isForeground,
  );
  const [permission, setPermission] = useState<EtaPermission>(null);
  const permissionRequest = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      permissionRequest.current?.abort();
      permissionRequest.current = null;
    },
    [],
  );
  const shareEta = useCallback(async () => {
    if (permissionRequest.current) return;
    const request = new AbortController();
    permissionRequest.current = request;
    setPermission('pending');
    try {
      const result = await Location.requestForegroundPermissionsAsync();
      if (!request.signal.aborted)
        setPermission(result.granted ? 'granted' : 'denied');
    } catch {
      if (!request.signal.aborted) setPermission('denied');
    } finally {
      if (permissionRequest.current === request)
        permissionRequest.current = null;
    }
  }, []);
  const clearEtaPermission = useCallback(() => setPermission(null), []);
  if (props.focused && foreground && props.bookingId)
    return (
      <ForegroundBooking
        {...props}
        bookingId={props.bookingId}
        etaPermission={permission}
        onShareEta={shareEta}
        onConsumePermission={clearEtaPermission}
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
  travel,
  complete,
  eta,
  cancellation,
  onInbox,
  etaPermission,
  onShareEta,
  onConsumePermission,
}: Omit<Props, 'bookingId' | 'focused'> & {
  bookingId: string;
  etaPermission: EtaPermission;
  onShareEta: () => Promise<void>;
  onConsumePermission: () => void;
}) {
  const { typography } = useTheme();
  const cache = useQueryClient();
  const addressRevision = useRef(0);
  const completionDialogOpen = useRef(false);
  const [confirmingCompletion, setConfirmingCompletion] = useState(false);
  useEffect(
    () => () => {
      completionDialogOpen.current = false;
    },
    [],
  );
  const [etaRevision, setEtaRevision] = useState(0);
  const [view, setView] = useState<{
    connection: 'connecting' | 'connected' | 'unavailable';
    revision: number;
  }>({ connection: watch ? 'connecting' : 'unavailable', revision: 0 });
  useEffect(() => {
    if (!watch) return;
    let watching = true;
    const stop = watch(bookingId, (event) => {
      if (event === 'eta-due') {
        if (watching) setEtaRevision((previous) => previous + 1);
        return;
      }
      if (watching) {
        addressRevision.current += 1;
        setView((previous) => ({
          connection: event === 'changed' ? previous.connection : event,
          revision: previous.revision + 1,
        }));
      }
    });
    return () => {
      watching = false;
      addressRevision.current += 1;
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
  const verifiedView =
    query.isFetchedAfterMount && !query.isFetching && !failed;
  const client =
    view.connection === 'connected' && verifiedView
      ? booking?.client
      : undefined;
  const refresh = () => query.refetch().catch(() => undefined);
  const refreshBooking = () =>
    Promise.all([
      cache.invalidateQueries({ queryKey: statusKey.slice(0, -1) }),
      cache.invalidateQueries({
        queryKey: queryKeys.bookings.barberLists(userId),
      }),
    ]);
  const transition = useMutation({
    mutationFn: async (action: BarberTravelAction) => {
      if (!travel) throw new Error('Travel action unavailable.');
      return travel(action, bookingId);
    },
    onSettled: refreshBooking,
    networkMode: 'always',
    retry: false,
  });
  const completion = useMutation({
    mutationFn: async () => {
      if (!complete) throw new Error('Completion unavailable.');
      await complete(bookingId);
    },
    onSettled: refreshBooking,
    networkMode: 'always',
    retry: false,
  });
  const directions = useMutation({
    mutationFn: async () => {
      const revision = addressRevision.current;
      const { data } = await query.refetch({ throwOnError: true });
      if (
        !isForeground() ||
        revision !== addressRevision.current ||
        !data?.client
      )
        throw new Error('Service address unavailable.');
      const { line1, suburb, state, postcode } = data.client.address;
      const destination = `${line1}, ${suburb} ${state} ${postcode}, Australia`;
      await Linking.openURL(
        'https://www.google.com/maps/dir/?api=1&destination=' +
          encodeURIComponent(destination),
      );
    },
    networkMode: 'always',
    retry: false,
  });
  const statusAction =
    booking?.status === BOOKING_STATUS_VALUE.PAID_CONFIRMED
      ? 'mark_on_the_way'
      : booking?.status === BOOKING_STATUS_VALUE.ON_THE_WAY
        ? 'mark_arrived'
        : null;
  const action =
    travel &&
    verifiedView &&
    statusAction &&
    booking?.actions.includes(statusAction)
      ? statusAction
      : null;
  const canComplete =
    complete && verifiedView && booking?.actions.includes('mark_job_complete');
  const responseDeadline =
    verifiedView && booking?.status === BOOKING_STATUS_VALUE.COMPLETED_BY_BARBER
      ? booking.clientRespondBy
      : undefined;
  const completionConflict =
    completion.error instanceof EdgeFunctionError &&
    completion.error.status === 409;
  const alreadyComplete =
    verifiedView &&
    (booking?.status === BOOKING_STATUS_VALUE.COMPLETED ||
      booking?.status === BOOKING_STATUS_VALUE.COMPLETED_BY_CLIENT);

  function closeCompletionDialog() {
    completionDialogOpen.current = false;
    setConfirmingCompletion(false);
  }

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
          {booking.status === BOOKING_STATUS_VALUE.ARRIVED ? (
            <Text style={typography.body}>
              Your customer can see that you’ve arrived.
            </Text>
          ) : null}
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
      {booking?.status === BOOKING_STATUS_VALUE.ON_THE_WAY ? (
        eta &&
        view.connection === 'connected' &&
        !failed &&
        booking.actions.includes('mark_arrived') ? (
          <BarberEtaCard
            bookingId={bookingId}
            api={eta}
            refreshRevision={etaRevision}
            permission={etaPermission}
            onShare={onShareEta}
            onConsumePermission={onConsumePermission}
          />
        ) : (
          <Text style={typography.body}>
            ETA unavailable. Your customer can see that you’re on the way.
          </Text>
        )
      ) : null}
      {responseDeadline ? (
        <Card variant="outlined">
          <Text accessibilityRole="header" style={typography.headline}>
            Waiting for customer response
          </Text>
          <Text style={typography.body}>
            Your customer can confirm or dispute by{' '}
            {formatBookingTime(responseDeadline)}.
          </Text>
          <Text style={typography.body}>
            If your customer confirms or the booking completes automatically
            after the response window, the earning becomes available in your
            QuickTrimr balance. Bank payouts are processed separately.
          </Text>
          <Text style={typography.body}>
            If your customer disputes, the earning stays pending during review.
          </Text>
        </Card>
      ) : null}
      {action ? (
        <Button
          label={
            action === 'mark_on_the_way' ? 'I’m on my way' : 'I’ve arrived'
          }
          loading={transition.isPending}
          disabled={directions.isPending || completion.isPending}
          onPress={() => transition.mutate(action)}
        />
      ) : null}
      {canComplete || completion.isPending ? (
        <Button
          label={
            completion.isPending ? 'Marking job complete…' : 'Mark job complete'
          }
          variant={action ? 'secondary' : 'primary'}
          disabled={transition.isPending || confirmingCompletion}
          loading={completion.isPending}
          onPress={() => {
            if (completionDialogOpen.current) return;
            completion.reset();
            completionDialogOpen.current = true;
            setConfirmingCompletion(true);
          }}
        />
      ) : null}
      <ConfirmDialog
        visible={confirmingCompletion}
        title="Mark this job complete?"
        consequence="Only mark the job complete once you’ve finished the service. Your customer will be asked to confirm or dispute."
        confirmLabel="Mark complete"
        cancelLabel="Keep booking open"
        onCancel={closeCompletionDialog}
        onConfirm={() => {
          if (!completionDialogOpen.current || !isForeground()) return;
          closeCompletionDialog();
          // The server checks the current booking under lock before changing it.
          completion.mutate();
        }}
      />
      {completion.isError && !responseDeadline ? (
        <Text accessibilityRole="alert" style={typography.body}>
          {completionConflict
            ? alreadyComplete
              ? 'This booking has already been completed.'
              : 'The booking changed. Check its latest status before marking it complete.'
            : 'Could not confirm completion. Check the booking status before trying again.'}
        </Text>
      ) : null}
      {transition.isError ? (
        <Text accessibilityRole="alert" style={typography.body}>
          Could not confirm the update. Check the booking status before trying
          again.
        </Text>
      ) : null}
      {client ? (
        <ClientDetails
          client={client}
          opening={directions.isPending}
          onDirections={() => directions.mutate()}
        />
      ) : directions.isPending ? (
        <LoadingState message="Checking service address…" />
      ) : null}
      {directions.isError ? (
        <Text accessibilityRole="alert" style={typography.body}>
          Could not open directions. Check the service address and try again.
        </Text>
      ) : null}
      {booking && watch && view.connection === 'unavailable' && !failed ? (
        <Text style={typography.caption}>
          Customer details need a live connection.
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
          eligible={
            !failed &&
            !transition.isPending &&
            !completion.isPending &&
            booking.actions.includes('cancel_booking')
          }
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
