import { useEffect, useRef, useState } from 'react';

import type { ObservedClientBooking } from './use-client-booking-detail';

export const responseWindowClosed = 'The response window has closed.';

export function useResponseCountdown(
  booking: ObservedClientBooking | null | undefined,
  active: boolean,
  refresh: () => void,
) {
  const [tick, setTick] = useState(() => performance.now());
  const completion = booking?.completion;
  const deadline = completion?.clientRespondBy;
  const windowMs =
    deadline && completion
      ? Date.parse(deadline) - Date.parse(completion.serverNow)
      : null;
  const deadlineAt =
    booking && windowMs !== null ? booking.observedAt + windowMs : null;
  const secondsLeft =
    booking && deadlineAt !== null
      ? Math.max(
          0,
          Math.ceil((deadlineAt - Math.max(tick, booking.observedAt)) / 1000),
        )
      : null;
  const ticking = active && secondsLeft !== null && secondsLeft > 0;
  useEffect(() => {
    if (!ticking) return;
    const timer = setInterval(() => setTick(performance.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);

  const refreshedDeadline = useRef<string | null>(null);
  useEffect(() => {
    if (
      active &&
      deadline &&
      secondsLeft === 0 &&
      windowMs !== null &&
      windowMs > 0 &&
      refreshedDeadline.current !== deadline
    ) {
      refreshedDeadline.current = deadline;
      refresh();
    }
  }, [active, deadline, refresh, secondsLeft, windowMs]);

  return { deadlineAt, secondsLeft };
}
