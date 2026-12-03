import { useEffect, useState } from 'react';

import type { ReviewableBooking } from './client-bookings-api';

export function useReviewAction(
  booking: ReviewableBooking | null | undefined,
  active: boolean,
) {
  const [now, setNow] = useState(() => performance.now());
  const deadline = booking?.reviewDeadlineAt;
  useEffect(() => {
    if (!active || deadline === undefined || now >= deadline) return;
    // This only controls the prompt. The backend decides if a review can be saved.
    const handle = setTimeout(
      () => setNow(performance.now()),
      Math.max(
        0,
        Math.min(2_147_483_647, Math.ceil(deadline - performance.now())),
      ),
    );
    return () => clearTimeout(handle);
  }, [active, deadline, now]);

  if (!active) return null;
  if (booking?.review?.reviewId) return 'View review';
  if (booking?.review?.eligible && deadline !== undefined && now < deadline)
    return 'Leave a review';
  return null;
}
