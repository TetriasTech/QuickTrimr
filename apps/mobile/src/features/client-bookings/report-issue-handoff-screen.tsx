import { EmptyState, ErrorState, LoadingState, Screen } from '@quicktrimr/ui';

import { useClientBookingDetail } from './use-client-booking-detail';
import {
  responseWindowClosed,
  useResponseCountdown,
} from './use-response-countdown';

import type { ClientBookingsApi } from './client-bookings-api';

export function ReportIssueHandoffScreen({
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
  const { booking, failed, live, query, refresh } = useClientBookingDetail(
    api,
    userId,
    bookingId,
    focused,
  );
  const { secondsLeft } = useResponseCountdown(booking, live, refresh);
  const action = { label: 'Back to booking', onPress: onBack };

  return (
    <Screen edges={['right', 'bottom', 'left']} scroll>
      {failed ? (
        <ErrorState message="Could not check this booking." onRetry={refresh} />
      ) : !live || query.isFetching ? (
        <LoadingState message="Checking booking eligibility…" />
      ) : !booking ? (
        <EmptyState
          message="This booking is unavailable."
          action={{ label: 'Back to bookings', onPress: onBookings }}
        />
      ) : (
        <EmptyState
          message={
            secondsLeft === 0
              ? responseWindowClosed
              : booking.actions.includes('report_issue')
                ? 'The dispute form is unavailable in this build.'
                : 'This booking is unavailable for issue reporting.'
          }
          action={action}
        />
      )}
    </Screen>
  );
}
