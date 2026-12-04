import { Stack } from 'expo-router';

import { useBrandNavigationOptions } from '@/brand/navigation';

// A profile deep link still has a native Back destination before search exists.
export const unstable_settings = { anchor: '(tabs)' };

export default function ClientLayout() {
  const navigationOptions = useBrandNavigationOptions();
  return (
    <Stack initialRouteName="(tabs)" screenOptions={navigationOptions}>
      <Stack.Screen
        name="(tabs)"
        options={{ fullScreenGestureEnabled: false }}
      />
    </Stack>
  );
}
