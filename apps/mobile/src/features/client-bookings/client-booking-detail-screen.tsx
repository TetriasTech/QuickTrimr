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
import { useQueryClient } from '@tanstack/react-query';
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
import { ClientCompletionControl } from './client-completion-control';
import { useClientBookingDetail } from './use-client-booking-detail';
import { useReviewAction } from './use-review-action';

import type { ClientBookingsApi } from './client-bookings-api';
import type { ObservedClientBooking } from './use-client-booking-detail';
import type { ClientCancellationApi } from '@/features/booking-requests/booking-request-api';
import type { CancelBookingReceipt } from '@quicktrimr/validation';

export function ClientBookingDetailScreen({
  api,
  cancellationApi,
  userId,
  bookingId,
  focused,
  onRecovery,
  onReportIssue,
  onReview,
}: {
  api: ClientBookingsApi;
  cancellationApi: ClientCancellationApi;
  userId: string;
  bookingId: string;
  focused: boolean;
  onRecovery?: (requestId: string) => void;
  onReportIssue?: (bookingId: string) => void;
  onReview?: (bookingId: string) => void;
}) {
  const { typography } = useTheme();
  const cache = useQueryClient();
  const { query, queryKey, active, booking, failed, live, refresh } =
    useClientBookingDetail(api, userId, bookingId, focused);
  const onTheWay = booking?.status === BOOKING_STATUS_VALUE.ON_THE_WAY;
  const review = useReviewAction(booking, live && Boolean(onReview));

  async function recorded(receipt?: CancelBookingReceipt) {
    if (!receipt || receipt.bookingId !== bookingId) return;
    await cache.cancelQueries({ queryKey });
    cache.setQueryData<ObservedClientBooking | null>(queryKey, (previous) =>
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

  async function reconcileCompletion() {
    await Promise.all([
      cache.invalidateQueries({ queryKey, exact: true }),
      cache.invalidateQueries({
        queryKey: queryKeys.bookings.clientLists(userId),
      }),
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
            {booking.completion && active ? null : (
              <Text style={typography.body}>
                {bookingNextStep(booking, !!onRecovery && !failed)}
              </Text>
            )}
          </Card>
          {review && onReview ? (
            <Button
              label={review}
              variant="secondary"
              onPress={() => onReview(booking.id)}
            />
          ) : null}
          {active ? (
            <ClientCompletionControl
              booking={booking}
              ready={live && !query.isFetching}
              complete={api.complete}
              {...(onReportIssue ? { onReportIssue } : {})}
              refresh={refresh}
              reconcile={reconcileCompletion}
            />
          ) : null}
          {live &&
          booking.status === BOOKING_STATUS_VALUE.DISPUTED &&
          onReportIssue ? (
            <Button
              label="View dispute"
              variant="secondary"
              onPress={() => onReportIssue(booking.id)}
            />
          ) : null}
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
