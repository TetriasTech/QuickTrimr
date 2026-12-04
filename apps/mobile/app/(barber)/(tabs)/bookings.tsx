import { formatAudCents } from '@quicktrimr/ui/presentation';
import { useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';

import { barberBookingsApi } from '@/features/barber-bookings/barber-bookings-api';
import { BookingList } from '@/features/bookings/booking-list';
import { BookingListRow } from '@/features/bookings/booking-list-row';
import { bookingListAppointment } from '@/features/bookings/booking-time';
import { useMobileSession } from '@/features/session/session-provider';
import { queryKeys } from '@/lib/query/query-keys';

const emptyMessages = {
  active: 'You have no active bookings.',
  upcoming: 'You have no upcoming appointments.',
  past: 'Your past bookings will appear here.',
} as const;

export default function BarberBookingsRoute() {
  const { supabase, userId } = useMobileSession();
  const focused = useIsFocused();
  const router = useRouter();
  const api = userId ? barberBookingsApi(supabase, userId) : null;
  return userId && api ? (
    <BookingList
      key={userId}
      focused={focused}
      keyForSegment={(segment) =>
        queryKeys.bookings.barberList(userId, segment)
      }
      load={api.list}
      rowKey={(booking) => booking.id}
      renderRow={(booking, segment) => (
        <BookingListRow
          title={booking.serviceName ?? 'Barber service'}
          detail={[booking.suburb, bookingListAppointment(booking, segment)]
            .filter(Boolean)
            .join(' · ')}
          price={`Booked ${formatAudCents(booking.grossCents)} · Original net ${formatAudCents(booking.barberNetCents)}`}
          status={booking.status}
          openLabel="View booking"
          onOpen={() =>
            router.push({
              pathname: '/(barber)/bookings/[bookingId]',
              params: { bookingId: booking.id },
            })
          }
        />
      )}
      emptyMessages={emptyMessages}
    />
  ) : null;
}
