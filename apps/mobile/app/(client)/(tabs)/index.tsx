import { BOOKING_TYPE_VALUE } from '@quicktrimr/shared';
import { useRouter } from 'expo-router';
import { Keyboard } from 'react-native';

import { DiscoveryHomeScreen } from '@/features/discovery/discovery-home-screen';
import { useMobileSession } from '@/features/session/session-provider';
import { mobileEnv } from '@/lib/env';
import { useBookingDraftStore } from '@/stores/booking-draft-store';

export default function ClientRoute() {
  const { userId } = useMobileSession();
  const router = useRouter();
  const patchDraft = useBookingDraftStore((draft) => draft.patchDraft);
  return userId ? (
    <DiscoveryHomeScreen
      key={userId}
      photoBaseUrl={mobileEnv.supabaseUrl}
      userId={userId}
      onSelectBarber={(barber, addressId) => {
        Keyboard.dismiss();
        patchDraft({
          selectedBarberId: barber.barberId,
          selectedServiceCategoryId: barber.serviceCategoryId,
          selectedAddressId: addressId,
          selectedBookingType: barber.availableUntil
            ? BOOKING_TYPE_VALUE.AVAILABLE_NOW
            : BOOKING_TYPE_VALUE.SCHEDULED,
          scheduledFor: null,
        });
        router.push({
          pathname: '/barbers/[barberId]',
          params: {
            barberId: barber.barberId,
            serviceCategoryId: barber.serviceCategoryId,
            fromDiscover: 'true',
          },
        });
      }}
      onFilters={(addressId, categoryId) => {
        Keyboard.dismiss();
        patchDraft({
          selectedAddressId: addressId,
          ...(categoryId ? { selectedServiceCategoryId: categoryId } : {}),
          selectedBarberId: null,
        });
        router.push('/discovery-filters');
      }}
    />
  ) : null;
}
