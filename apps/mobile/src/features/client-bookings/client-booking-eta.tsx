import { useEffect, useState } from 'react';

import { ArrivalEstimate } from '@/features/bookings/arrival-estimate';

import type { ClientBookingsApi } from './client-bookings-api';
import type { FreshEta } from '@quicktrimr/validation';

export function ClientBookingEta({
  bookingId,
  watch,
}: {
  bookingId: string;
  watch: ClientBookingsApi['watchEta'];
}) {
  const [estimate, setEstimate] = useState<FreshEta | null>(null);

  useEffect(() => {
    let connected = false;
    let newestAt = -Infinity;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    function clear() {
      clearTimeout(expiry);
      setEstimate(null);
    }
    const stop = watch(bookingId, (event) => {
      if (event.type === 'connection') {
        connected = event.connected;
        if (!connected) clear();
        return;
      }
      if (event.type === 'unavailable') {
        const invalidatedAt = Date.parse(event.invalidatedAt);
        if (invalidatedAt >= newestAt) {
          newestAt = invalidatedAt;
          clear();
        }
        return;
      }
      if (!connected) return;
      const received = event.estimate;
      const calculatedAt = Date.parse(received.etaUpdatedAt);
      const expiresAt = Date.parse(received.etaExpiresAt);
      const lifetime = Math.min(
        expiresAt - Date.now(),
        expiresAt - calculatedAt,
      );
      if (calculatedAt <= newestAt || lifetime <= 0) return;
      newestAt = calculatedAt;
      clearTimeout(expiry);
      setEstimate(received);
      // The timer only removes displayed data after the server's expiry.
      expiry = setTimeout(clear, lifetime);
    });
    return () => {
      stop();
      clearTimeout(expiry);
    };
  }, [bookingId, watch]);

  return <ArrivalEstimate estimate={estimate} />;
}
