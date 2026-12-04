import { EmptyState, Screen } from '@quicktrimr/ui';
import { createBookingRequestRequestSchema } from '@quicktrimr/validation';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo } from 'react';

import { bookingRequestApi } from '@/features/booking-requests/booking-request-api';
import { BookingRequestReviewScreen } from '@/features/booking-requests/review-screen';
import { useMobileSession } from '@/features/session/session-provider';
import { useBookingDraftStore } from '@/stores/booking-draft-store';

export default function RequestReviewRoute() {
  const router = useRouter();
  const { source } = useLocalSearchParams<{ source?: string }>();
  const { userId, supabase } = useMobileSession();
  const draft = useBookingDraftStore();
  const api = useMemo(
    () => bookingRequestApi(supabase, userId ?? ''),
    [supabase, userId],
  );
  const parsed = createBookingRequestRequestSchema.safeParse({
    bookingType: draft.selectedBookingType,
    barberId: draft.selectedBarberId,
    serviceCategoryId: draft.selectedServiceCategoryId,
    clientAddressId: draft.selectedAddressId,
    ...(draft.scheduledFor ? { scheduledFor: draft.scheduledFor } : {}),
  });
  const edit = () => {
    if (source === 'scheduled') router.dismissTo('/requests/choose-time');
    else if (source === 'discover') router.dismissTo('/(client)/(tabs)');
    else router.dismissTo('/discovery-filters');
  };
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Request review',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId && parsed.success ? (
        <BookingRequestReviewScreen
          userId={userId}
          input={parsed.data}
          api={api}
          onEdit={edit}
          onSent={(requestId) => {
            draft.patchDraft({ selectedBarberId: null });
            router.replace({
              pathname: '/sandbox-payment/[requestId]',
              params: { requestId },
            });
          }}
          onExisting={() =>
            router.push({
              pathname: '/requests/[requestId]',
              params: {
                requestId:
                  draft.selectedBookingType === 'available_now'
                    ? 'active'
                    : 'latest',
              },
            })
          }
        />
      ) : (
        <Screen edges={['right', 'bottom', 'left']}>
          <EmptyState
            message="Choose a barber and service address to start a request."
            action={{
              label: 'Back to discovery',
              onPress: () => router.dismissTo('/(client)/(tabs)'),
            }}
          />
        </Screen>
      )}
    </>
  );
}
