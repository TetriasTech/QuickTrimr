import { Stack, useRouter } from 'expo-router';

import { ClientAddressesScreen } from '@/features/addresses/client-addresses-screen';
import { useMobileSession } from '@/features/session/session-provider';

export default function ClientAddressesRoute() {
  const router = useRouter();
  const { userId } = useMobileSession();
  return userId ? (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Locations',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      <ClientAddressesScreen
        key={userId}
        userId={userId}
        topInset={false}
        onBack={() =>
          router.canGoBack() ? router.back() : router.dismissTo('/')
        }
      />
    </>
  ) : null;
}
