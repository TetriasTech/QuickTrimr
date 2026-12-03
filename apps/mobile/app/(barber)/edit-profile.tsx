import { Stack } from 'expo-router';

import { BarberProfileScreen } from '@/features/onboarding/screens/barber-profile-screen';
import { useMobileSession } from '@/features/session/session-provider';

export default function EditBarberProfileRoute() {
  const { userId } = useMobileSession();
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Edit barber profile',
          headerBackButtonDisplayMode: 'minimal',
          fullScreenGestureEnabled: false,
        }}
      />
      {userId && <BarberProfileScreen key={userId} userId={userId} editing />}
    </>
  );
}
