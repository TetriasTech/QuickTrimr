import { USER_ROLE_VALUE } from '@quicktrimr/shared';
import {
  BrandLockup,
  Button,
  Screen,
  radius,
  spacing,
  useTheme,
} from '@quicktrimr/ui';
import { Pressable, Text, View } from 'react-native';

import { LineIcon } from '@/components/line-icon';
import { ServiceIcon } from '@/features/services/service-icon';

import type { CreateOrSyncProfileRequest } from '@quicktrimr/validation';

type SignupRole = CreateOrSyncProfileRequest['role'];

const roles = [
  {
    role: USER_ROLE_VALUE.CLIENT,
    label: 'Customer',
    detail: 'Find and book a barber near you.',
  },
  {
    role: USER_ROLE_VALUE.BARBER,
    label: 'Barber',
    detail: 'Offer mobile cuts and manage bookings.',
  },
] as const;

const customerArtwork =
  '<path d="M19 10c0 5-7 10-7 10s-7-5-7-10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.3"/>';

export function AccountRoleScreen({
  onChoose,
  onBack,
  backLabel,
}: {
  onChoose: (role: SignupRole) => void;
  onBack: () => void;
  backLabel: string;
}) {
  const { colors, typography } = useTheme();
  return (
    <Screen
      scroll
      contentContainerStyle={{
        gap: spacing.lg,
        paddingHorizontal: spacing.inset,
      }}
    >
      <Button
        label="← Back"
        accessibilityLabel={backLabel}
        variant="ghost"
        size="small"
        style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }}
        onPress={onBack}
      />
      <BrandLockup />
      <Text accessibilityRole="header" style={typography.title}>
        Choose your account type
      </Text>
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        {roles.map(({ role, label, detail }) => (
          <Pressable
            key={role}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityHint={detail}
            onPress={() => onChoose(role)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.compact,
              paddingVertical: spacing.md,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              backgroundColor: pressed ? colors.surface : colors.transparent,
            })}
          >
            <View
              style={{
                padding: spacing.sm,
                borderRadius: radius.sm,
                backgroundColor: colors.surface,
              }}
            >
              {role === USER_ROLE_VALUE.CLIENT ? (
                <LineIcon
                  artwork={customerArtwork}
                  color={colors.accent}
                  size={24}
                />
              ) : (
                <ServiceIcon
                  service="Haircut"
                  color={colors.accent}
                  size={24}
                />
              )}
            </View>
            <View style={{ flex: 1, gap: spacing.xs }}>
              <Text style={typography.headline}>{label}</Text>
              <Text style={typography.subhead}>{detail}</Text>
            </View>
            <Text importantForAccessibility="no" style={typography.title}>
              ›
            </Text>
          </Pressable>
        ))}
      </View>
    </Screen>
  );
}
