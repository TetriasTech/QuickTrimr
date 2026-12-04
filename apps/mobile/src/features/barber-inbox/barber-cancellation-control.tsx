import {
  CANCELLATION_REFUND_STATUS_VALUE,
  toIntegerCents,
} from '@quicktrimr/shared';
import { Button, Card, ConfirmDialog, spacing, useTheme } from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Text } from 'react-native';

import { standingLabels } from '@/features/availability/availability-presentation';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';

import type { BarberInboxApi } from './barber-inbox-api';
import type {
  BarberCancellationPreview,
  BarberCancellationReceipt,
} from '@quicktrimr/validation';

function standingText(
  consequence: BarberCancellationPreview | BarberCancellationReceipt,
  preview: boolean,
) {
  const r = consequence.reliability;
  const messages = [
    preview
      ? `Standing after cancellation: ${standingLabels[r.level]}.`
      : `Standing at cancellation: ${standingLabels[r.level]}.`,
  ];
  if (!consequence.recordsReliabilityOffence)
    messages.unshift('No reliability penalty applies to this cancellation.');
  if (r.requiresHumanReinstatement) {
    messages.push(
      'A QuickTrimr admin must reinstate you before you can take new bookings.',
    );
    return messages.join(' ');
  }
  if (r.cooldownUntil) {
    const end = new Date(r.cooldownUntil).toLocaleString();
    messages.push(
      preview
        ? `Estimated Available Now pause until ${end}.`
        : `Available Now pause ends at ${end}.`,
    );
  }
  if (r.level === 'watch') messages.push('This standing carries a warning.');
  if (r.level === 'restricted')
    messages.push(
      'Your profile appears after other eligible barbers in search.',
    );
  if (r.suspensionReviewEligible)
    messages.push('QuickTrimr can now review your standing for suspension.');
  else if (r.reviewRequired)
    messages.push('QuickTrimr can review your standing.');
  if (r.recoveryEligibleAt) {
    const recovery = new Date(r.recoveryEligibleAt).toLocaleString();
    messages.push(
      `Eligible for good standing by ${recovery} if there are no further offences.`,
    );
  }
  return messages.join(' ');
}

export function BarberCancellationResult({
  receipt,
  refreshing,
  onRefresh,
}: {
  receipt: BarberCancellationReceipt;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { typography } = useTheme();
  const amount = formatAudCents(receipt.refundCents);
  const refund = {
    [CANCELLATION_REFUND_STATUS_VALUE.PENDING]: `The customer’s full ${amount} refund is being processed.`,
    [CANCELLATION_REFUND_STATUS_VALUE.SUCCEEDED]: `The customer was refunded ${amount} in full.`,
    [CANCELLATION_REFUND_STATUS_VALUE.FAILED]: `QuickTrimr is reviewing the customer’s ${amount} refund.`,
  }[receipt.refundStatus];
  return (
    <Card style={{ gap: spacing.sm }}>
      <Text accessibilityRole="header" style={typography.headline}>
        Booking cancelled
      </Text>
      <Text style={typography.body}>
        {refund} You receive {formatAudCents(toIntegerCents(0))}.
      </Text>
      <Text style={typography.body}>{standingText(receipt, false)}</Text>
      {receipt.refundStatus === CANCELLATION_REFUND_STATUS_VALUE.PENDING ? (
        <Button
          label="Check refund status"
          variant="secondary"
          loading={refreshing}
          onPress={onRefresh}
        />
      ) : null}
    </Card>
  );
}

export function BarberCancellationControl({
  api,
  bookingId,
  eligible,
  onRecorded,
  onRefresh,
}: {
  api: BarberInboxApi['cancellation'];
  bookingId: string;
  eligible: boolean;
  onRecorded: (receipt: BarberCancellationReceipt) => void | Promise<void>;
  onRefresh: () => void;
}) {
  const { typography } = useTheme();
  const [confirmation, setConfirmation] = useState<BarberCancellationPreview>();
  const [message, setMessage] = useState<string>();
  const current = useRef<
    'previewing' | 'committing' | BarberCancellationPreview
  >(undefined);
  function fail(cause: unknown) {
    if (cause instanceof EdgeFunctionError && cause.status === 409) {
      setMessage(
        cause.response.error === 'review_changed'
          ? 'The cancellation impact changed. Review it again before cancelling.'
          : 'You can no longer cancel this booking. Check its latest status.',
      );
    } else {
      setMessage(
        'Could not check cancellation. Refresh the booking before trying again.',
      );
    }
    onRefresh();
  }

  const preview = useMutation({
    mutationFn: () => api.preview(bookingId),
    onSuccess: (result) => {
      current.current = result;
      setConfirmation(result);
    },
    onError: fail,
    onSettled: () => {
      if (current.current === 'previewing') current.current = undefined;
    },
  });
  const cancel = useMutation({
    mutationFn: (reviewed: BarberCancellationPreview) =>
      api.confirm(reviewed.bookingId, reviewed.reviewToken),
    onSuccess: onRecorded,
    onError: fail,
    onSettled: () => {
      current.current = undefined;
    },
  });
  const busy = preview.isPending || cancel.isPending;
  return (
    <>
      {message ? (
        <Text accessibilityRole="alert" style={typography.body}>
          {message}
        </Text>
      ) : null}
      {eligible ? (
        <Button
          label={
            preview.isPending
              ? 'Checking cancellation…'
              : cancel.isPending
                ? 'Cancelling booking…'
                : 'Cancel booking'
          }
          variant="secondary"
          loading={busy}
          disabled={busy || confirmation !== undefined}
          onPress={() => {
            if (current.current) return;
            current.current = 'previewing';
            setMessage(undefined);
            preview.mutate();
          }}
        />
      ) : null}
      <ConfirmDialog
        visible={confirmation !== undefined}
        title="Cancel this booking?"
        consequence={
          confirmation
            ? `The customer will receive a full ${formatAudCents(confirmation.refundCents)} refund. You receive ${formatAudCents(toIntegerCents(0))}.\n\n${standingText(confirmation, true)}`
            : ''
        }
        confirmLabel="Cancel booking"
        cancelLabel="Keep booking"
        destructive
        onCancel={() => {
          if (current.current !== confirmation) return;
          current.current = undefined;
          setConfirmation(undefined);
        }}
        onConfirm={() => {
          if (!confirmation || current.current !== confirmation) return;
          current.current = 'committing';
          setConfirmation(undefined);
          cancel.mutate(confirmation);
        }}
      />
    </>
  );
}
