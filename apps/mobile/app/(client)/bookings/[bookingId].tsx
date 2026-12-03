import { EmptyState, Screen } from '@quicktrimr/ui';
import { postgresUuidSchema } from '@quicktrimr/validation';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { useMemo } from 'react';
import { Platform } from 'react-native';

import { clientCancellationApi } from '@/features/booking-requests/booking-request-api';
import { ClientBookingDetailScreen } from '@/features/client-bookings/client-booking-detail-screen';
import { clientBookingsApi } from '@/features/client-bookings/client-bookings-api';
import { useMobileSession } from '@/features/session/session-provider';
import { readStripeSandboxPublishableKey } from '@/lib/env';

export default function ClientBookingDetailRoute() {
  const { bookingId } = useLocalSearchParams();
  const { supabase, userId } = useMobileSession();
  const id = postgresUuidSchema.safeParse(bookingId);
  const router = useRouter();
  const focused = useIsFocused();
  const api = useMemo(
    () => (userId ? clientBookingsApi(supabase, userId) : null),
    [supabase, userId],
  );
  const paymentAvailable =
    __DEV__ && Platform.OS !== 'web' && !!readStripeSandboxPublishableKey();

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Booking details',
          headerShown: true,
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId && api && id.success ? (
        <ClientBookingDetailScreen
          key={userId + id.data}
          api={api}
          cancellationApi={clientCancellationApi(supabase, userId)}
          userId={userId}
          bookingId={id.data}
          focused={focused}
          onReview={(id) =>
            router.push({
              pathname: '/booking-review/[bookingId]',
              params: { bookingId: id },
            })
          }
          onReportIssue={(id) =>
            router.push({
              pathname: '/report-issue/[bookingId]',
              params: { bookingId: id },
            })
          }
          {...(paymentAvailable
            ? {
                onRecovery: (requestId: string) =>
                  router.push({
                    pathname: '/sandbox-payment/[requestId]',
                    params: { requestId, recovery: 'yes', bookingId: id.data },
                  }),
              }
            : {})}
        />
      ) : (
        <Screen edges={['right', 'bottom', 'left']}>
          <EmptyState message="This booking is unavailable." />
        </Screen>
      )}
    </>
  );
}
