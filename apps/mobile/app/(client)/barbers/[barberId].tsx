import { BOOKING_TYPE_VALUE } from '@quicktrimr/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { useMemo } from 'react';

import { publicProfileApi } from '@/features/public-profiles/public-profile-api';
import { PublicBarberProfileScreen } from '@/features/public-profiles/public-profile-screen';
import { useMobileSession } from '@/features/session/session-provider';
import { mobileEnv } from '@/lib/env';
import { useBookingDraftStore } from '@/stores/booking-draft-store';

export default function BarberProfileRoute() {
  const { barberId, fromDiscover } = useLocalSearchParams<{
    barberId: string;
    fromDiscover?: string;
  }>();
  const { supabase, userId } = useMobileSession();
  const router = useRouter();
  const active = useIsFocused();
  const canBook = useBookingDraftStore(
    (draft) =>
      draft.selectedBarberId === barberId &&
      !!draft.selectedBookingType &&
      !!draft.selectedAddressId,
  );
  const api = useMemo(
    () => publicProfileApi(supabase, userId ?? '', barberId),
    [supabase, userId, barberId],
  );

  function bookService(serviceCategoryId: string) {
    const draft = useBookingDraftStore.getState();
    if (
      draft.selectedBarberId !== barberId ||
      !draft.selectedBookingType ||
      !draft.selectedAddressId
    )
      return;
    draft.patchDraft({ selectedServiceCategoryId: serviceCategoryId });
    if (
      draft.selectedBookingType === BOOKING_TYPE_VALUE.SCHEDULED &&
      (fromDiscover === 'true' || !draft.scheduledFor)
    ) {
      router.push('/requests/choose-time');
      return;
    }
    router.push({
      pathname: '/requests/review',
      params: fromDiscover === 'true' ? { source: 'discover' } : {},
    });
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Barber profile',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId ? (
        <PublicBarberProfileScreen
          key={`${userId}:${barberId}`}
          userId={userId}
          barberId={barberId}
          api={api}
          active={active}
          photoBaseUrl={mobileEnv.supabaseUrl}
          {...(canBook ? { onBookService: bookService } : {})}
          onBack={() =>
            router.canGoBack()
              ? router.back()
              : router.replace('/(client)/(tabs)')
          }
        />
      ) : null}
    </>
  );
}
