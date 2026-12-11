import { Button, spacing, useTheme } from '@quicktrimr/ui';
import { Linking, Text, View } from 'react-native';

import { usePushNotifications } from './push-provider';

export function PushPermissionAction({
  audience,
}: {
  audience: 'customer' | 'barber';
}) {
  const push = usePushNotifications();
  const { typography } = useTheme();
  if (!push || ['checking', 'unavailable', 'enabled'].includes(push.status))
    return null;

  const updates =
    audience === 'customer'
      ? 'booking responses and updates'
      : 'new requests and booking updates';
  const denied = push.status === 'denied';
  const error = push.status === 'error';
  return (
    <View style={{ alignItems: 'flex-start', gap: spacing.compact }}>
      <Text
        style={typography.caption}
        accessibilityRole={denied || error ? 'alert' : undefined}
      >
        {denied
          ? `Notifications are off. You may miss ${updates}, which are still available in QuickTrimr.`
          : error
            ? 'Notifications could not be enabled. You can still use QuickTrimr.'
            : `Get alerts for ${updates}.`}
      </Text>
      <Button
        label={
          denied
            ? 'Open notification settings'
            : error
              ? 'Retry notifications'
              : 'Enable notifications'
        }
        variant="ghost"
        size="small"
        loading={push.status === 'enabling'}
        onPress={
          denied
            ? () => {
                Linking.openSettings().catch(() => undefined);
              }
            : push.enable
        }
      />
    </View>
  );
}
