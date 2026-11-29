import { bookingCancellationQuote } from '@quicktrimr/domain';
import {
  BOOKING_STATUS_VALUE,
  BOOKING_TYPE_VALUE,
  CANCELLATION_REFUND_STATUS_VALUE,
  REQUEST_STATUS_VALUE,
  toIntegerCents,
} from '@quicktrimr/shared';
import { Button, Card, ConfirmDialog, spacing, useTheme } from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Text } from 'react-native';

import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';

import type { ClientCancellationApi } from './booking-request-api';
import type { BookingStatus } from '@quicktrimr/shared';
import type {
  CancelBookingReceipt,
  ClientBookingRequestStatus,
  ClientCancellationPreview,
} from '@quicktrimr/validation';

type Confirmation =
  | { kind: 'request'; id: string }
  | { kind: 'booking'; preview: ClientCancellationPreview };

const cancellablePaidStatuses = new Set<BookingStatus>([
  BOOKING_STATUS_VALUE.PAID_CONFIRMED,
  BOOKING_STATUS_VALUE.ON_THE_WAY,
  BOOKING_STATUS_VALUE.ARRIVED,
]);

function consequence(confirmation: Confirmation) {
  const zero = formatAudCents(toIntegerCents(0));
  if (confirmation.kind === 'request')
    return `There’s no cancellation fee before acceptance. Any card hold will be released. Refund: ${zero}. Barber payment: ${zero}.`;
  const preview = confirmation.preview;
  const quote = bookingCancellationQuote({ ...preview, actor: 'client' });
  const refund = formatAudCents(toIntegerCents(quote.refundCents));
  const barber = formatAudCents(toIntegerCents(quote.barberInconvenienceCents));
  if (quote.ruleApplied === 'RULE-CANCEL-02')
    return `There’s no cancellation fee outside the Scheduled cancellation window. Full refund: ${refund}. Barber payment: ${barber}.`;
  const rule =
    preview.bookingType === BOOKING_TYPE_VALUE.SCHEDULED
      ? 'Late Scheduled cancellation'
      : 'Available Now cancellation after acceptance';
  return `${rule}. Partial refund: ${refund}. Barber payment: ${barber}.`;
}

export function BookingCancellationReceipt({
  receipt,
  fetching,
  onRefresh,
}: {
  receipt: CancelBookingReceipt;
  fetching: boolean;
  onRefresh: () => void;
}) {
  const { typography } = useTheme();
  const refund = formatAudCents(receipt.refundCents);
  const message = {
    [CANCELLATION_REFUND_STATUS_VALUE.PENDING]: `Your ${refund} refund is being processed.`,
    [CANCELLATION_REFUND_STATUS_VALUE.SUCCEEDED]: `Refund issued: ${refund}.`,
    [CANCELLATION_REFUND_STATUS_VALUE.FAILED]: `Your ${refund} refund needs review.`,
  }[receipt.refundStatus];
  return (
    <Card style={{ gap: spacing.md }}>
      <Text style={typography.editorial} accessibilityRole="header">
        Booking cancelled
      </Text>
      <Text style={typography.body}>{message}</Text>
      <Button
        label="Check refund status"
        variant="secondary"
        loading={fetching}
        onPress={onRefresh}
      />
    </Card>
  );
}

export function ClientCancellationControl({
  api,
  request,
  onRecorded,
  onRefresh,
}: {
  api: ClientCancellationApi;
  request: ClientBookingRequestStatus;
  onRecorded: (receipt?: CancelBookingReceipt) => void;
  onRefresh: () => void;
}) {
  const { typography } = useTheme();
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const current = useRef<Confirmation | 'previewing' | 'committing' | null>(
    null,
  );
  const [message, setMessage] = useState<string | null>(null);
  function present(value: Confirmation | null) {
    current.current = value;
    setConfirmation(value);
  }
  function failed(cause: unknown) {
    if (cause instanceof EdgeFunctionError && cause.status === 409) {
      setMessage(
        cause.response.error === 'review_changed'
          ? 'The refund amount changed. Review the new amount before cancelling.'
          : 'This booking or request can no longer be cancelled here. Check its latest status.',
      );
    } else {
      setMessage(
        'Could not confirm cancellation. Check the latest status before trying again.',
      );
    }
    onRefresh();
  }

  const preview = useMutation({
    mutationFn: api.preview,
    onSuccess: (terms) => present({ kind: 'booking', preview: terms }),
    onError: failed,
    onSettled: () => {
      if (current.current === 'previewing') current.current = null;
    },
  });
  const cancel = useMutation({
    mutationFn: async (choice: Confirmation) => {
      if (choice.kind === 'booking')
        return api.cancelBooking(
          choice.preview.bookingId,
          choice.preview.reviewToken,
        );
      await api.cancelRequest(choice.id);
      return undefined;
    },
    onSuccess: onRecorded,
    onError: failed,
    onSettled: () => {
      current.current = null;
    },
  });

  const pending = request.status === REQUEST_STATUS_VALUE.PENDING;
  const booking = request.booking;
  const paid =
    request.status === REQUEST_STATUS_VALUE.ACCEPTED &&
    booking &&
    cancellablePaidStatuses.has(booking.status);
  const label = pending ? 'Cancel request' : 'Cancel booking';
  const busy = preview.isPending || cancel.isPending;
  return (
    <>
      {message ? (
        <Text accessibilityRole="alert" style={typography.body}>
          {message}
        </Text>
      ) : null}
      {pending || paid ? (
        <Button
          label={label}
          variant="secondary"
          loading={busy}
          disabled={busy || confirmation !== null}
          onPress={() => {
            if (current.current !== null) return;
            setMessage(null);
            if (pending) present({ kind: 'request', id: request.id });
            else if (booking) {
              current.current = 'previewing';
              preview.mutate(booking.id);
            }
          }}
        />
      ) : null}
      <ConfirmDialog
        visible={confirmation !== null}
        title={
          confirmation?.kind === 'request'
            ? 'Cancel this request?'
            : 'Cancel this booking?'
        }
        consequence={confirmation ? consequence(confirmation) : ''}
        confirmLabel={
          confirmation?.kind === 'request' ? 'Cancel request' : 'Cancel booking'
        }
        cancelLabel={
          confirmation?.kind === 'request' ? 'Keep request' : 'Keep booking'
        }
        destructive
        onCancel={() => {
          if (current.current === confirmation) present(null);
        }}
        onConfirm={() => {
          if (!confirmation || current.current !== confirmation) return;
          present(null);
          current.current = 'committing';
          cancel.mutate(confirmation);
        }}
      />
    </>
  );
}
