import { Stack } from 'expo-router';

import { useBrandNavigationOptions } from '@/brand/navigation';

export const unstable_settings = { anchor: '(tabs)' };

export default function BarberLayout() {
  const navigationOptions = useBrandNavigationOptions();
  return (
    <Stack screenOptions={navigationOptions}>
      <Stack.Screen
        name="(tabs)"
        options={{ fullScreenGestureEnabled: false }}
      />
    </Stack>
  );
}
