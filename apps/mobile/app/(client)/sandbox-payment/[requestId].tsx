import { EmptyState, Screen } from '@quicktrimr/ui';
import { postgresUuidSchema } from '@quicktrimr/validation';
import { StripeProvider } from '@stripe/stripe-react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Platform } from 'react-native';

import { authoriseBookingRequest } from '@/features/booking-requests/booking-request-api';
import { PaymentAuthorisationScreen } from '@/features/payment-authorisation/payment-authorisation-screen';
import { useMobileSession } from '@/features/session/session-provider';
import { getMobileAppScheme } from '@/lib/app-identity';
import { readStripeSandboxPublishableKey } from '@/lib/env';
import { queryKeys } from '@/lib/query/query-keys';

export default function SandboxPaymentRoute() {
  const { requestId, recovery, bookingId } = useLocalSearchParams();
  const router = useRouter();
  const cache = useQueryClient();
  const id = postgresUuidSchema.safeParse(requestId);
  const returnBooking = postgresUuidSchema.safeParse(bookingId);
  const { supabase, userId } = useMobileSession();
  const publishableKey =
    Platform.OS === 'web'
      ? undefined
      : readStripeSandboxPublishableKey(__DEV__);
  return (
    <>
      <Stack.Screen
        options={{ headerShown: true, title: 'Card authorisation' }}
      />
      {publishableKey && id.success && userId ? (
        <StripeProvider
          publishableKey={publishableKey}
          urlScheme={getMobileAppScheme()}
        >
          <PaymentAuthorisationScreen
            key={userId + id.data}
            requestId={id.data}
            recovery={recovery === 'yes'}
            onDone={() => {
              cache
                .invalidateQueries({
                  queryKey: queryKeys.bookingRequests.all,
                })
                .catch(() => undefined);
              if (recovery === 'yes' && returnBooking.success) {
                cache
                  .invalidateQueries({
                    queryKey: queryKeys.bookings.clientLists(userId),
                  })
                  .catch(() => undefined);
                cache
                  .invalidateQueries({
                    queryKey: queryKeys.bookings.clientDetail(
                      userId,
                      returnBooking.data,
                    ),
                  })
                  .catch(() => undefined);
                router.dismissTo({
                  pathname: '/(client)/bookings/[bookingId]',
                  params: { bookingId: returnBooking.data },
                });
              } else {
                router.replace({
                  pathname: '/requests/[requestId]',
                  params: { requestId: id.data },
                });
              }
            }}
            authorise={(input) =>
              authoriseBookingRequest(supabase, userId, input)
            }
          />
        </StripeProvider>
      ) : (
        <Screen scroll>
          <EmptyState message="Card authorisation is unavailable." />
        </Screen>
      )}
    </>
  );
}
