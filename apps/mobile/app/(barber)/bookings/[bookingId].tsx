import { postgresUuidSchema } from '@quicktrimr/validation';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { useMemo } from 'react';

import { barberBookingsApi } from '@/features/barber-bookings/barber-bookings-api';
import { BarberBookingStatusScreen } from '@/features/barber-inbox/barber-booking-status-screen';
import { barberInboxApi } from '@/features/barber-inbox/barber-inbox-api';
import { useMobileSession } from '@/features/session/session-provider';

export default function BarberBookingStatusRoute() {
  const router = useRouter();
  const { bookingId } = useLocalSearchParams();
  const { supabase, userId } = useMobileSession();
  const focused = useIsFocused();
  const api = userId ? barberInboxApi(supabase, userId) : null;
  const bookings = useMemo(
    () => (userId ? barberBookingsApi(supabase, userId) : null),
    [supabase, userId],
  );
  const validId = postgresUuidSchema.safeParse(bookingId);
  const onInbox = () => router.dismissTo('/(barber)/(tabs)/request-inbox');
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Booking details',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId && api && bookings ? (
        <BarberBookingStatusScreen
          key={userId}
          read={bookings.detail}
          watch={bookings.watch}
          travel={bookings.travel}
          complete={bookings.complete}
          eta={bookings.eta}
          cancellation={api.cancellation}
          bookingId={validId.success ? validId.data : null}
          userId={userId}
          focused={focused}
          onInbox={onInbox}
        />
      ) : null}
    </>
  );
}
