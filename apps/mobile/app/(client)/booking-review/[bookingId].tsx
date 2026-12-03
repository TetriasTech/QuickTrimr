import { EmptyState, Screen } from '@quicktrimr/ui';
import { postgresUuidSchema } from '@quicktrimr/validation';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { useMemo } from 'react';

import { clientBookingsApi } from '@/features/client-bookings/client-bookings-api';
import { ClientReviewScreen } from '@/features/client-bookings/client-review-screen';
import { useMobileSession } from '@/features/session/session-provider';

export default function ClientReviewRoute() {
  const { bookingId } = useLocalSearchParams();
  const { supabase, userId } = useMobileSession();
  const router = useRouter();
  const focused = useIsFocused();
  const id = postgresUuidSchema.safeParse(bookingId);
  const api = useMemo(
    () => (userId ? clientBookingsApi(supabase, userId) : null),
    [supabase, userId],
  );
  const onBookings = () => router.dismissTo('/bookings');
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Booking review',
          headerShown: true,
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId && api && id.success ? (
        <ClientReviewScreen
          key={userId + id.data}
          api={api}
          userId={userId}
          bookingId={id.data}
          focused={focused}
          onBack={() =>
            router.dismissTo({
              pathname: '/bookings/[bookingId]',
              params: { bookingId: id.data },
            })
          }
        />
      ) : (
        <Screen edges={['right', 'bottom', 'left']}>
          <EmptyState
            message="This booking is unavailable."
            action={{ label: 'Back to bookings', onPress: onBookings }}
          />
        </Screen>
      )}
    </>
  );
}
