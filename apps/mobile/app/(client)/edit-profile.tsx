import { Stack } from 'expo-router';

import { ClientProfileScreen } from '@/features/onboarding/screens/client-profile-screen';
import { useMobileSession } from '@/features/session/session-provider';

export default function EditClientProfileRoute() {
  const { userId } = useMobileSession();
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          title: 'Edit profile',
          headerBackButtonDisplayMode: 'minimal',
        }}
      />
      {userId && <ClientProfileScreen key={userId} userId={userId} editing />}
    </>
  );
}
