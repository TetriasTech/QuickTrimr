import { Card, Button, StatusBadge, useTheme } from '@quicktrimr/ui';
import { Stack, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { Text } from 'react-native';

import { barberBookingsApi } from '@/features/barber-bookings/barber-bookings-api';
import { BarberBookingMoney } from '@/features/barber-bookings/barber-money';
import { BookingList } from '@/features/bookings/booking-list';
import { bookingAppointment } from '@/features/bookings/booking-time';
import { useMobileSession } from '@/features/session/session-provider';
import { queryKeys } from '@/lib/query/query-keys';

import type { BarberBookingSummary } from '@quicktrimr/validation';

const emptyMessages = {
  active: 'You have no active bookings.',
  upcoming: 'You have no upcoming appointments.',
  past: 'Your past bookings will appear here.',
} as const;

function BookingCard({
  booking,
  onOpen,
}: {
  booking: BarberBookingSummary;
  onOpen: () => void;
}) {
  const { typography } = useTheme();
  return (
    <Card variant="outlined">
      <StatusBadge status={booking.status} />
      <Text accessibilityRole="header" style={typography.headline}>
        {booking.serviceName ?? 'Barber service'}
      </Text>
      <Text style={typography.body}>
        {booking.suburb ? `${booking.suburb} · ` : ''}
        {bookingAppointment(booking)}
      </Text>
      <BarberBookingMoney booking={booking} />
      <Button
        label="View booking"
        size="small"
        variant="secondary"
        onPress={onOpen}
      />
    </Card>
  );
}

export default function BarberBookingsRoute() {
  const { supabase, userId } = useMobileSession();
  const focused = useIsFocused();
  const router = useRouter();
  const api = userId ? barberBookingsApi(supabase, userId) : null;
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Bookings',
          headerShown: true,
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId && api ? (
        <BookingList
          key={userId}
          focused={focused}
          keyForSegment={(segment) =>
            queryKeys.bookings.barberList(userId, segment)
          }
          load={api.list}
          rowKey={(booking) => booking.id}
          renderRow={(booking) => (
            <BookingCard
              booking={booking}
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
      ) : null}
    </>
  );
}
