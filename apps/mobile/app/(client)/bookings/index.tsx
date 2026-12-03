import { Stack, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';

import { clientBookingsApi } from '@/features/client-bookings/client-bookings-api';
import { ClientBookingsScreen } from '@/features/client-bookings/client-bookings-screen';
import { useMobileSession } from '@/features/session/session-provider';

export default function ClientBookingsRoute() {
  const { supabase, userId } = useMobileSession();
  const focused = useIsFocused();
  const router = useRouter();

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Bookings',
          headerShown: true,
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId ? (
        <ClientBookingsScreen
          key={userId}
          api={clientBookingsApi(supabase, userId)}
          userId={userId}
          focused={focused}
          onReview={(id) =>
            router.push({
              pathname: '/booking-review/[bookingId]',
              params: { bookingId: id },
            })
          }
          onOpen={({ kind, id }) => {
            if (kind === 'request')
              router.push({
                pathname: '/requests/[requestId]',
                params: { requestId: id },
              });
            else
              router.push({
                pathname: '/(client)/bookings/[bookingId]',
                params: { bookingId: id },
              });
          }}
        />
      ) : null}
    </>
  );
}
