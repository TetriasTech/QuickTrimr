import { bookingCancellationQuote } from '@quicktrimr/domain';
import {
  BOOKING_TYPE_VALUE,
  CANCELLATION_REFUND_STATUS_VALUE,
  toIntegerCents,
} from '@quicktrimr/shared';
import {
  Button,
  Card,
  ConfirmDialog,
  radius,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { formatAudCents } from '@quicktrimr/ui/presentation';
import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View, Pressable } from 'react-native';

import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';

import type { ClientCancellationApi } from './booking-request-api';
import type {
  CancelBookingReceipt,
  ClientCancellationPreview,
} from '@quicktrimr/validation';

type Confirmation =
  | { kind: 'request'; id: string }
  | { kind: 'booking'; preview: ClientCancellationPreview };

function consequence(confirmation: Confirmation) {
  if (confirmation.kind === 'request')
    return 'There’s no cancellation fee before acceptance. Any card hold will be released.';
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

function RequestCancellationDialog({
  visible,
  text,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  text: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { colors, typography } = useTheme();
  return (
    <Modal
      transparent
      visible={visible}
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          paddingHorizontal: spacing.lg,
        }}
      >
        <Pressable
          accessible={false}
          onPress={onCancel}
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: colors.background, opacity: 0.76 },
          ]}
        />
        <View
          accessibilityViewIsModal
          style={{
            gap: spacing.md,
            padding: spacing.lg,
            borderRadius: radius.lg,
            borderColor: colors.border,
            borderWidth: 1,
            backgroundColor: colors.surface,
          }}
        >
          <Text accessibilityRole="header" style={typography.title}>
            Cancel this request?
          </Text>
          <Text style={typography.body}>{text}</Text>
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
              gap: spacing.sm,
            }}
          >
            <Button
              label="Keep request"
              variant="ghost"
              size="small"
              onPress={onCancel}
            />
            <Button
              label="Cancel request"
              variant="destructive"
              size="small"
              onPress={onConfirm}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function ClientCancellationControl({
  api,
  target,
  onRecorded,
  onRefresh,
}: {
  api: ClientCancellationApi;
  target: { kind: 'request' | 'booking'; id: string } | null;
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

  const label =
    target?.kind === 'request' ? 'Cancel request' : 'Cancel booking';
  const busy = preview.isPending || cancel.isPending;
  function keep() {
    if (current.current === confirmation) present(null);
  }

  function confirm() {
    if (!confirmation || current.current !== confirmation) return;
    present(null);
    current.current = 'committing';
    cancel.mutate(confirmation);
  }

  return (
    <>
      {message ? (
        <Text accessibilityRole="alert" style={typography.body}>
          {message}
        </Text>
      ) : null}
      {target ? (
        <Button
          label={label}
          variant="secondary"
          loading={busy}
          disabled={busy || confirmation !== null}
          onPress={() => {
            if (current.current !== null) return;
            setMessage(null);
            if (target.kind === 'request')
              present({ kind: 'request', id: target.id });
            else {
              current.current = 'previewing';
              preview.mutate(target.id);
            }
          }}
        />
      ) : null}
      {confirmation?.kind === 'request' ? (
        <RequestCancellationDialog
          visible
          text={consequence(confirmation)}
          onCancel={keep}
          onConfirm={confirm}
        />
      ) : (
        <ConfirmDialog
          visible={confirmation?.kind === 'booking'}
          title="Cancel this booking?"
          consequence={confirmation ? consequence(confirmation) : ''}
          confirmLabel="Cancel booking"
          cancelLabel="Keep booking"
          destructive
          onCancel={keep}
          onConfirm={confirm}
        />
      )}
    </>
  );
}
