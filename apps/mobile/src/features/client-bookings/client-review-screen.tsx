import { reviewStars, reviewTextMaxChars } from '@quicktrimr/shared';
import {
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
import { createReviewRequestSchema } from '@quicktrimr/validation';
import {
  focusManager,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Keyboard, Text } from 'react-native';

import { ReviewStars } from '@/features/reviews/review-stars';
import { EdgeFunctionError } from '@/lib/api/invoke-edge-function';
import { queryKeys } from '@/lib/query/query-keys';

import { useClientBookingDetail } from './use-client-booking-detail';
import { useReviewAction } from './use-review-action';

import type { ClientBookingsApi } from './client-bookings-api';
import type { CreateReviewRequest } from '@quicktrimr/validation';
import type { ReactNode } from 'react';

export function ClientReviewScreen({
  api,
  userId,
  bookingId,
  focused,
  onBack,
}: {
  api: ClientBookingsApi;
  userId: string;
  bookingId: string;
  focused: boolean;
  onBack: () => void;
}) {
  const { colors, typography } = useTheme();
  const cache = useQueryClient();
  const { booking, failed, live, query, queryKey, refresh } =
    useClientBookingDetail(api, userId, bookingId, focused);
  const action = useReviewAction(booking, live);
  const [rating, setRating] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(false);
  const submitting = useRef(false);
  const trimmed = text.trim();
  const draft = createReviewRequestSchema.safeParse({
    bookingId,
    rating,
    ...(trimmed ? { text: trimmed } : {}),
  });
  const issueFor = (field: string) =>
    checked && !draft.success
      ? draft.error.issues.find((issue) => issue.path[0] === field)?.message
      : undefined;

  async function reconcileBooking() {
    await Promise.all([
      cache.invalidateQueries({ queryKey, exact: true }),
      cache.invalidateQueries({
        queryKey: queryKeys.bookings.clientLists(userId),
      }),
    ]);
  }

  const submission = useMutation({
    mutationFn: (input: CreateReviewRequest) => api.createReview(input),
    retry: false,
    networkMode: 'always',
    async onSuccess() {
      await Promise.all([
        reconcileBooking(),
        cache.invalidateQueries({
          queryKey: queryKeys.publicProfiles.forClient(userId),
        }),
        cache.invalidateQueries({ queryKey: queryKeys.discovery.all }),
      ]);
    },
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
  const conflict =
    code === 'review_window_closed' || code === 'booking_not_reviewable';
  const saved = submission.data
    ? {
        rating: submission.data.rating,
        text: submission.variables?.text ?? null,
      }
    : booking?.savedReview;
  const canReview = action === 'Leave a review' && !conflict;
  const ready = canReview && !query.isFetching && !submission.isPending;

  function submit() {
    if (submitting.current || !ready || !focusManager.isFocused()) return;
    setChecked(true);
    if (!draft.success) return;
    submitting.current = true;
    Keyboard.dismiss();
    submission.mutate(draft.data);
  }

  let content: ReactNode;
  if (saved && (submission.data || live) && focused) {
    content = (
      <Card style={{ gap: spacing.md }}>
        <Text accessibilityRole="header" style={typography.editorial}>
          {submission.data ? 'Review submitted' : 'Your review'}
        </Text>
        <ReviewStars rating={saved.rating} />
        <Text style={typography.subhead}>
          {saved.rating} out of {reviewStars.max} stars
        </Text>
        {saved.text ? (
          <Text selectable style={typography.body}>
            {saved.text}
          </Text>
        ) : null}
        <Button label="Back to booking" onPress={onBack} variant="secondary" />
      </Card>
    );
  } else if (failed) {
    content = (
      <ErrorState message="Could not check this booking." onRetry={refresh} />
    );
  } else if (!live) {
    content = <LoadingState message="Checking review eligibility…" />;
  } else if (canReview || submission.isPending) {
    const ratingError = issueFor('rating');
    const count = Array.from(trimmed).length;
    content = (
      <>
        <Card style={{ gap: spacing.md }}>
          <Text accessibilityRole="header" style={typography.editorial}>
            How was your cut?
          </Text>
          <Text style={typography.subhead}>
            {booking?.barberName ?? 'Your barber'}
          </Text>
          <ReviewStars
            rating={rating}
            onChange={setRating}
            disabled={submission.isPending}
          />
          <Text accessibilityLiveRegion="polite" style={typography.caption}>
            {rating === null
              ? 'Tap the left or right half of a star.'
              : `${rating} out of ${reviewStars.max} stars`}
          </Text>
          {ratingError ? (
            <Text
              accessibilityRole="alert"
              style={[typography.caption, { color: colors.danger }]}
            >
              Choose a star rating.
            </Text>
          ) : null}
          <TextInput
            label="Comment (optional)"
            placeholder="Share what stood out"
            value={text}
            onChangeText={setText}
            editable={!submission.isPending}
            error={issueFor('text')}
            multiline
            textAlignVertical="top"
            style={{ minHeight: spacing.xl * 3 }}
          />
          <Text
            style={[
              typography.caption,
              count > reviewTextMaxChars && { color: colors.danger },
            ]}
          >
            {count} / {reviewTextMaxChars} characters
          </Text>
          <Text style={typography.caption}>
            Your rating and comment appear anonymously on the barber’s profile.
          </Text>
        </Card>
        {submission.isError ? (
          <Text
            accessibilityRole="alert"
            style={[typography.caption, { color: colors.danger }]}
          >
            Could not submit your review. Your rating and comment are still
            here.
          </Text>
        ) : null}
        <Button
          label={submission.isPending ? 'Submitting…' : 'Submit review'}
          loading={submission.isPending}
          disabled={!ready}
          onPress={submit}
        />
        <Button
          label="Back to booking"
          variant="secondary"
          disabled={submission.isPending}
          onPress={onBack}
        />
      </>
    );
  } else {
    const closed =
      code === 'review_window_closed' ||
      (!conflict && booking?.review?.deadline);
    const message =
      code === 'review_already_exists' || booking?.review?.reviewId
        ? 'A review already exists for this booking.'
        : closed
          ? 'The review window has closed.'
          : 'This booking is unavailable for reviews.';
    content = (
      <EmptyState
        message={message}
        action={{ label: 'Back to booking', onPress: onBack }}
      />
    );
  }

  return (
    <Screen edges={['right', 'bottom', 'left']} scroll>
      {content}
    </Screen>
  );
}
