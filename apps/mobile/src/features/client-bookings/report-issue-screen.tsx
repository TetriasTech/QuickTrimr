import { Host, Picker } from '@expo/ui';
import {
  BOOKING_STATUS_VALUE,
  CLIENT_DISPUTE_REASONS,
  clientDisputeDescriptionLength,
} from '@quicktrimr/shared';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
  Screen,
  TextInput,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { getStatusPresentation } from '@quicktrimr/ui/presentation';
import { clientDisputeFormSchema } from '@quicktrimr/validation';
import {
  focusManager,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Keyboard, Text, View } from 'react-native';

import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { queryKeys } from '@/lib/query/query-keys';

import { useClientBookingDetail } from './use-client-booking-detail';
import {
  responseWindowClosed,
  useResponseCountdown,
} from './use-response-countdown';

import type { ClientBookingsApi } from './client-bookings-api';
import type { DisputeStatus } from '@quicktrimr/shared';
import type { OpenDisputeRequest } from '@quicktrimr/validation';
import type { ReactNode } from 'react';

const reasonLabels = {
  service_not_provided: 'Service not provided',
  service_issue: 'Incomplete or different service',
  conduct_or_safety: 'Conduct or safety concern',
  other: 'Something else',
} satisfies Record<(typeof CLIENT_DISPUTE_REASONS)[number], string>;

function DisputeReceipt({
  id,
  status,
  submitted,
  onBack,
}: {
  id: string;
  status: DisputeStatus;
  submitted: boolean;
  onBack: () => void;
}) {
  const { typography } = useTheme();
  const badge = getStatusPresentation('dispute', status);
  return (
    <Card style={{ gap: spacing.md }}>
      <Text accessibilityRole="header" style={typography.headline}>
        {submitted ? 'Report submitted' : 'Dispute details'}
      </Text>
      <Badge label={badge.label} tone={badge.tone} />
      {submitted ? (
        <Text style={typography.body}>
          Your report is ready for admin review.
        </Text>
      ) : null}
      <View style={{ gap: spacing.xs }}>
        <Text style={typography.caption}>Dispute reference</Text>
        <Text selectable style={typography.body}>
          {id}
        </Text>
      </View>
      <Button label="Back to booking" variant="secondary" onPress={onBack} />
    </Card>
  );
}

export function ReportIssueScreen({
  api,
  userId,
  bookingId,
  focused,
  onBack,
  onBookings,
}: {
  api: ClientBookingsApi;
  userId: string;
  bookingId: string;
  focused: boolean;
  onBack: () => void;
  onBookings: () => void;
}) {
  const { colors, typography } = useTheme();
  const cache = useQueryClient();
  const { booking, failed, live, query, queryKey, refresh } =
    useClientBookingDetail(api, userId, bookingId, focused);
  const { deadlineAt, secondsLeft } = useResponseCountdown(
    booking,
    live,
    refresh,
  );
  const [reasonCategory, setReasonCategory] = useState('');
  const [description, setDescription] = useState('');
  const [checked, setChecked] = useState(false);
  const submitting = useRef(false);
  const draft = clientDisputeFormSchema.safeParse({
    reasonCategory,
    description,
  });
  const issueFor = (field: string) =>
    checked && !draft.success
      ? draft.error.issues.find((issue) => issue.path[0] === field)?.message
      : undefined;
  const action = { label: 'Back to booking', onPress: onBack };

  async function reconcileBooking() {
    await Promise.all([
      cache.invalidateQueries({ queryKey, exact: true }),
      cache.invalidateQueries({
        queryKey: queryKeys.bookings.clientLists(userId),
      }),
    ]);
  }

  const submission = useMutation({
    mutationFn: (request: OpenDisputeRequest) => api.openDispute(request),
    networkMode: 'always',
    retry: false,
    onSuccess: reconcileBooking,
    async onError(error) {
      if (
        error instanceof EdgeFunctionError &&
        [403, 409].includes(error.status)
      )
        await reconcileBooking();
      submitting.current = false;
    },
  });
  const code =
    submission.error instanceof EdgeFunctionError
      ? submission.error.response.error
      : null;
  const showExisting =
    code === 'dispute_already_open' ||
    booking?.status === BOOKING_STATUS_VALUE.DISPUTED;
  const existing = useQuery({
    queryKey: queryKeys.bookings.clientDispute(userId, bookingId),
    queryFn: ({ signal }) => api.latestDispute(bookingId, signal),
    enabled:
      live &&
      Boolean(booking) &&
      showExisting &&
      !submission.isPending &&
      !submission.isSuccess,
    staleTime: 0,
  });
  const windowClosed = secondsLeft === 0 || code === 'dispute_window_closed';
  const canReport =
    !windowClosed && Boolean(booking?.actions.includes('report_issue'));
  const ready = live && !query.isFetching && canReport;
  const count = Array.from(description.trim()).length;
  const maximum = clientDisputeDescriptionLength.max;
  const descriptionError = issueFor('description');
  const reasonError = issueFor('reasonCategory');

  function submit() {
    if (submitting.current || !ready || !focusManager.isFocused()) return;
    if (deadlineAt !== null && performance.now() >= deadlineAt) {
      refresh();
      return;
    }
    setChecked(true);
    if (!draft.success) return;
    submitting.current = true;
    Keyboard.dismiss();
    submission.mutate({ bookingId, ...draft.data });
  }

  let content: ReactNode;
  if (submission.data && focused) {
    content = <DisputeReceipt {...submission.data} submitted onBack={onBack} />;
  } else if (failed) {
    content = (
      <ErrorState message="Could not check this booking." onRetry={refresh} />
    );
  } else if (!live) {
    content = <LoadingState message="Checking booking eligibility…" />;
  } else if (!booking) {
    content = (
      <EmptyState
        message="This booking is unavailable."
        action={{ label: 'Back to bookings', onPress: onBookings }}
      />
    );
  } else if (showExisting && !submission.isPending) {
    if (existing.isError || existing.fetchStatus === 'paused') {
      content = (
        <ErrorState
          message="Could not load the existing dispute."
          onRetry={() => {
            existing.refetch().catch(() => undefined);
          }}
        />
      );
    } else if (!existing.isFetchedAfterMount || existing.isFetching) {
      content = <LoadingState message="Loading your dispute…" />;
    } else {
      content = existing.data ? (
        <DisputeReceipt {...existing.data} submitted={false} onBack={onBack} />
      ) : (
        <EmptyState message="This dispute is unavailable." action={action} />
      );
    }
  } else if (canReport || submission.isPending) {
    content = (
      <>
        <Card style={{ gap: spacing.md }}>
          <Text accessibilityRole="header" style={typography.headline}>
            Tell us what happened
          </Text>
          <Text style={typography.body}>
            QuickTrimr will mark the booking as disputed and hold the barber’s
            earning while an admin reviews your report.
          </Text>
          <View style={{ gap: spacing.xs }}>
            <Text style={typography.eyebrow}>Reason</Text>
            <Host matchContents seedColor={colors.accent}>
              <Picker
                testID="dispute-reason"
                selectedValue={reasonCategory}
                enabled={!submission.isPending}
                onValueChange={setReasonCategory}
              >
                <Picker.Item value="" label="Choose a reason" />
                {CLIENT_DISPUTE_REASONS.map((reason) => (
                  <Picker.Item
                    key={reason}
                    value={reason}
                    label={reasonLabels[reason]}
                  />
                ))}
              </Picker>
            </Host>
            {reasonError ? (
              <Text
                accessibilityRole="alert"
                style={[typography.caption, { color: colors.danger }]}
              >
                {reasonError}
              </Text>
            ) : null}
          </View>
          <TextInput
            label="Description"
            placeholder="Describe what happened"
            value={description}
            onChangeText={setDescription}
            editable={!submission.isPending}
            error={descriptionError}
            multiline
            textAlignVertical="top"
            style={{ minHeight: spacing.xl * 3 }}
          />
          <Text
            style={[
              typography.caption,
              count > maximum && { color: colors.danger },
            ]}
          >
            {count.toLocaleString('en-AU')} / {maximum.toLocaleString('en-AU')}{' '}
            characters
          </Text>
        </Card>
        {submission.isError ? (
          <Text
            accessibilityRole="alert"
            style={[typography.body, { color: colors.danger }]}
          >
            Could not submit your report. Your description is still here. Try
            again.
          </Text>
        ) : null}
        <Button
          label={submission.isPending ? 'Submitting…' : 'Submit report'}
          loading={submission.isPending}
          disabled={!ready}
          onPress={submit}
        />
      </>
    );
  } else {
    content = (
      <EmptyState
        message={
          windowClosed
            ? responseWindowClosed
            : 'This booking is unavailable for issue reporting.'
        }
        action={action}
      />
    );
  }

  return (
    <Screen edges={['right', 'bottom', 'left']} scroll>
      {content}
    </Screen>
  );
}
