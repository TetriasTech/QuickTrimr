import { Stack, useRouter } from 'expo-router';

import { ClientBookingUpdatesScreen } from '@/features/client-bookings/client-booking-updates-screen';
import { useMobileSession } from '@/features/session/session-provider';

export default function NotificationsRoute() {
  const router = useRouter();
  const { userId } = useMobileSession();

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Notifications',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId ? (
        <ClientBookingUpdatesScreen
          key={userId}
          userId={userId}
          onOpen={({ kind, targetId }) => {
            if (kind === 'booking')
              router.push({
                pathname: '/(client)/bookings/[bookingId]',
                params: { bookingId: targetId },
              });
            else
              router.push({
                pathname: '/requests/[requestId]',
                params: { requestId: targetId },
              });
          }}
        />
      ) : null}
    </>
  );
}
