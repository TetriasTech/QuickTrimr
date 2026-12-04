import { Screen, sizes, spacing, useTheme } from '@quicktrimr/ui';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import {
  appearanceLabels,
  useAppAppearance,
  type AppearancePreference,
} from '@/brand/appearance';

const options = [
  'dark',
  'light',
  'system',
] as const satisfies readonly AppearancePreference[];

export default function AppearanceRoute() {
  const { preference, setPreference } = useAppAppearance();
  const { colors, typography } = useTheme();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  return (
    <Screen
      scroll
      edges={['left', 'right', 'bottom']}
      contentContainerStyle={{
        gap: spacing.sm,
        paddingHorizontal: spacing.inset,
      }}
    >
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border }}>
        {options.map((option) => (
          <Pressable
            key={option}
            accessibilityRole="radio"
            accessibilityLabel={appearanceLabels[option]}
            accessibilityState={{
              checked: preference === option,
              disabled: saving,
            }}
            disabled={saving}
            onPress={() => {
              if (option === preference) return;
              setSaving(true);
              setError(false);
              setPreference(option)
                .catch(() => setError(true))
                .finally(() => setSaving(false));
            }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: spacing.md,
              paddingVertical: spacing.compact,
              minHeight: sizes.controlMedium,
              borderBottomWidth: 1,
              borderBottomColor: colors.border,
              backgroundColor: pressed ? colors.surface : colors.transparent,
            })}
          >
            <View>
              <Text style={typography.headline}>
                {appearanceLabels[option]}
              </Text>
              {option === 'system' ? (
                <Text style={typography.caption}>
                  Follow your device setting
                </Text>
              ) : null}
            </View>
            {preference === option ? (
              <Text
                importantForAccessibility="no"
                style={[typography.headline, { color: colors.accent }]}
              >
                ✓
              </Text>
            ) : null}
          </Pressable>
        ))}
      </View>
      {error ? (
        <Text
          accessibilityRole="alert"
          style={[typography.body, { color: colors.danger }]}
        >
          Could not save your appearance setting. Try again.
        </Text>
      ) : null}
    </Screen>
  );
}
