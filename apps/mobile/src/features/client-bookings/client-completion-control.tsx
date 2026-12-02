import { BOOKING_STATUS_VALUE } from '@quicktrimr/shared';
import { Button, Card, ConfirmDialog, spacing, useTheme } from '@quicktrimr/ui';
import { focusManager, useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Text } from 'react-native';

import {
  formatBookingTime,
  formatCountdown,
} from '@/features/bookings/booking-time';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';

import {
  responseWindowClosed,
  useResponseCountdown,
} from './use-response-countdown';

import type { ClientBookingsApi } from './client-bookings-api';
import type { ObservedClientBooking } from './use-client-booking-detail';

const earlyConsequence =
  'Completing now ends the booking and skips the response window. You won’t be able to report an issue through this booking afterwards.';

export function ClientCompletionControl({
  booking,
  ready,
  complete,
  onReportIssue,
  refresh,
  reconcile,
}: {
  booking: ObservedClientBooking;
  ready: boolean;
  complete: ClientBookingsApi['complete'];
  onReportIssue?: (bookingId: string) => void;
  refresh: () => void;
  reconcile: () => Promise<void>;
}) {
  const { typography } = useTheme();
  const { deadlineAt, secondsLeft } = useResponseCountdown(
    booking,
    true,
    refresh,
  );
  const [review, setReview] = useState<'early' | 'response' | null>(null);
  const reviewOpen = useRef(false);
  useEffect(
    () => () => {
      reviewOpen.current = false;
    },
    [],
  );
  const mutation = useMutation({
    mutationFn: () => complete(booking.id),
    onSettled: reconcile,
    networkMode: 'always',
    retry: false,
  });
  const code =
    mutation.error instanceof EdgeFunctionError
      ? mutation.error.response.error
      : null;
  const windowClosed = secondsLeft === 0 || code === 'response_window_closed';
  const response = booking.completion;
  const canConfirm =
    booking.actions.includes('confirm_complete') && !windowClosed;
  const canReport =
    booking.actions.includes('report_issue') && !windowClosed && onReportIssue;
  const completed = ready && booking.status === BOOKING_STATUS_VALUE.COMPLETED;

  function closeReview() {
    reviewOpen.current = false;
    setReview(null);
  }

  function withinDisplayedWindow() {
    if (deadlineAt === null || performance.now() < deadlineAt) return true;
    refresh();
    return false;
  }

  return (
    <>
      {response || canConfirm || mutation.isPending ? (
        <Card variant="outlined" style={{ gap: spacing.sm }}>
          <Text accessibilityRole="header" style={typography.headline}>
            {response ? 'Confirm your service' : 'Finish your booking'}
          </Text>
          {response ? (
            windowClosed ? (
              <>
                <Text accessibilityRole="alert" style={typography.body}>
                  {responseWindowClosed}
                </Text>
                <Button
                  variant="secondary"
                  label="Check booking status"
                  onPress={refresh}
                  disabled={!ready}
                />
              </>
            ) : response.clientRespondBy && secondsLeft !== null ? (
              <>
                <Text style={typography.caption}>Time left to respond</Text>
                <Text
                  style={[typography.price, { fontVariant: ['tabular-nums'] }]}
                >
                  {formatCountdown(secondsLeft)}
                </Text>
                <Text style={typography.body}>
                  Respond by {formatBookingTime(response.clientRespondBy)}.
                </Text>
                <Text style={typography.body}>
                  If you take no action, the booking is due to complete
                  automatically and the earning becomes available in your
                  barber’s QuickTrimr balance.
                </Text>
                {!canConfirm && !canReport ? (
                  <Text style={typography.body}>
                    Responses are currently unavailable.
                  </Text>
                ) : null}
              </>
            ) : (
              <Text style={typography.body}>
                The response deadline is unavailable.
              </Text>
            )
          ) : (
            <Text style={typography.body}>{earlyConsequence}</Text>
          )}
          {canConfirm || mutation.isPending ? (
            <Button
              label={
                mutation.isPending
                  ? 'Confirming…'
                  : response
                    ? 'Confirm completion'
                    : 'Mark complete'
              }
              loading={mutation.isPending}
              disabled={!ready || review !== null}
              onPress={() => {
                if (reviewOpen.current || !withinDisplayedWindow()) return;
                mutation.reset();
                reviewOpen.current = true;
                setReview(response ? 'response' : 'early');
              }}
            />
          ) : null}
          {canReport ? (
            <Button
              label="Report an issue"
              variant="secondary"
              disabled={!ready || mutation.isPending || review !== null}
              onPress={() => {
                if (withinDisplayedWindow()) canReport(booking.id);
              }}
            />
          ) : null}
        </Card>
      ) : null}
      <ConfirmDialog
        visible={review !== null}
        title={
          review === 'early'
            ? 'Finish this booking now?'
            : 'Confirm your service is complete?'
        }
        consequence={
          review === 'early'
            ? earlyConsequence
            : 'Confirming completes the booking and makes the earning available in your barber’s QuickTrimr balance.'
        }
        confirmLabel={
          review === 'early' ? 'Mark complete' : 'Confirm completion'
        }
        cancelLabel="Keep booking open"
        onCancel={closeReview}
        onConfirm={() => {
          if (!reviewOpen.current || !focusManager.isFocused()) return;
          closeReview();
          // The server rechecks the current status and cutoff under lock.
          if (withinDisplayedWindow()) mutation.mutate();
        }}
      />
      {mutation.isError && !completed && !(windowClosed && response) ? (
        <Text accessibilityRole="alert" style={typography.body}>
          {code === 'response_window_closed'
            ? responseWindowClosed
            : code === 'already_completed'
              ? 'This booking has already been completed.'
              : 'Could not confirm completion. Check the booking status before trying again.'}
        </Text>
      ) : null}
    </>
  );
}
