import { Button, useTheme } from '@quicktrimr/ui';
import { useMutation } from '@tanstack/react-query';
import { Text } from 'react-native';

import { usePushNotifications } from '@/features/push-notifications/push-provider';

export function SignOutButton() {
  const { colors, typography } = useTheme();
  const push = usePushNotifications();
  const signOut = useMutation({
    networkMode: 'always',
    mutationFn: async () => {
      if (!push) throw new Error('Could not sign out.');
      await push.signOut();
    },
  });

  return (
    <>
      {signOut.isError && (
        <Text
          accessibilityRole="alert"
          style={{ ...typography.body, color: colors.danger }}
        >
          Could not sign out. Check your connection and try again.
        </Text>
      )}
      <Button
        label={signOut.isError ? 'Try sign-out again' : 'Sign out'}
        variant="ghost"
        size="small"
        loading={signOut.isPending}
        onPress={() => signOut.mutate()}
      />
    </>
  );
}
