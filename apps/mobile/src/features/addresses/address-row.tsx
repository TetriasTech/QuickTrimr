import { sizes, spacing, useTheme } from '@quicktrimr/ui';
import { Pressable, Text, View } from 'react-native';

export function AddressRow({
  title,
  detail,
  onPress,
  selected,
  disabled = false,
  action,
}: {
  title: string;
  detail: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  action?: string;
}) {
  const { colors, typography } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${action ? action + ' ' : ''}${title}, ${detail}`}
      accessibilityState={{
        disabled,
        ...(selected === undefined ? {} : { selected }),
      }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.md,
        minHeight: sizes.controlMedium,
        paddingVertical: spacing.compact,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        opacity: pressed || disabled ? 0.64 : 1,
      })}
    >
      <View style={{ flex: 1, gap: spacing.xs }}>
        <Text style={typography.headline}>{title}</Text>
        <Text style={typography.subhead}>{detail}</Text>
      </View>
      <Text
        importantForAccessibility="no"
        style={[
          typography.headline,
          { color: selected ? colors.accent : colors.textMuted },
        ]}
      >
        {selected ? '✓' : '›'}
      </Text>
    </Pressable>
  );
}
