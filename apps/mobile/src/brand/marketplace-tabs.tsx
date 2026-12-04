import { useTheme } from '@quicktrimr/ui';
import { NativeTabs } from 'expo-router/unstable-native-tabs';

export function MarketplaceTabs({ barber = false }: { barber?: boolean }) {
  const { brand, colors } = useTheme();
  return (
    <NativeTabs
      backgroundColor={colors.background}
      tintColor={colors.accent}
      iconColor={{ default: colors.textMuted, selected: colors.accent }}
      labelStyle={{
        default: { fontFamily: brand.fonts.medium, color: colors.textMuted },
        selected: { fontFamily: brand.fonts.bold, color: colors.accent },
      }}
      blurEffect="none"
      disableTransparentOnScrollEdge
      disableIndicator
    >
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Icon
          sf={barber ? 'house' : 'safari'}
          md={barber ? 'home' : 'explore'}
        />
        <NativeTabs.Trigger.Label>
          {barber ? 'Home' : 'Discover'}
        </NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      {barber && (
        <NativeTabs.Trigger name="request-inbox">
          <NativeTabs.Trigger.Icon sf="tray" md="inbox" />
          <NativeTabs.Trigger.Label>Requests</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      )}
      <NativeTabs.Trigger name="bookings">
        <NativeTabs.Trigger.Icon sf="calendar" md="calendar_month" />
        <NativeTabs.Trigger.Label>Bookings</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="profile">
        <NativeTabs.Trigger.Icon sf="person.crop.circle" md="account_circle" />
        <NativeTabs.Trigger.Label>Profile</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
