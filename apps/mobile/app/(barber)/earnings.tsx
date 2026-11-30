import { Stack, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';

import { barberEarningsApi } from '@/features/barber-earnings/barber-earnings-api';
import { BarberEarningsScreen } from '@/features/barber-earnings/barber-earnings-screen';
import { useMobileSession } from '@/features/session/session-provider';

export default function BarberEarningsRoute() {
  const { supabase, userId } = useMobileSession();
  const focused = useIsFocused();
  const router = useRouter();
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Earnings & balance',
          headerShown: true,
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId ? (
        <BarberEarningsScreen
          key={userId}
          api={barberEarningsApi(supabase, userId)}
          userId={userId}
          focused={focused}
          onBooking={(bookingId) =>
            router.push({
              pathname: '/(barber)/bookings/[bookingId]',
              params: { bookingId },
            })
          }
        />
      ) : null}
    </>
  );
}
