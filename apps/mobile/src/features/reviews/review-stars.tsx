import { reviewStars } from '@quicktrimr/shared';
import { sizes, spacing, useTheme } from '@quicktrimr/ui';
import { Pressable, StyleSheet, Text, View } from 'react-native';

const positions = Array.from(
  { length: reviewStars.max },
  (_, index) => index + 1,
);
const incrementActions = [{ name: 'increment' }, { name: 'decrement' }];

function Star({ fill }: { fill: number }) {
  const { colors } = useTheme();
  return (
    <View pointerEvents="none">
      <Text style={[styles.glyph, { color: colors.textMuted }]}>☆</Text>
      {fill > 0 ? (
        <View style={[styles.fill, { width: fill === 1 ? '100%' : '50%' }]}>
          <Text style={[styles.glyph, { color: colors.accent }]}>★</Text>
        </View>
      ) : null}
    </View>
  );
}

export function ReviewStars({
  rating,
  onChange,
  disabled = false,
}: {
  rating: number | null;
  onChange?: (rating: number) => void;
  disabled?: boolean;
}) {
  const label =
    rating === null
      ? 'No rating selected'
      : `${rating} out of ${reviewStars.max} stars`;
  return (
    <View
      accessible
      accessibilityLabel={onChange ? 'Star rating' : label}
      accessibilityRole={onChange ? 'adjustable' : 'image'}
      accessibilityState={{ disabled }}
      {...(onChange
        ? {
            accessibilityValue: { text: label },
            accessibilityActions: incrementActions,
            onAccessibilityAction: ({ nativeEvent }) => {
              if (disabled) return;
              const direction = nativeEvent.actionName === 'decrement' ? -1 : 1;
              const next = (rating ?? 0) + direction * reviewStars.step;
              onChange(
                Math.max(reviewStars.min, Math.min(reviewStars.max, next)),
              );
            },
          }
        : {})}
      style={styles.row}
    >
      {positions.map((position) => {
        const value = rating ?? 0;
        const half = position - reviewStars.step;
        return onChange ? (
          <View key={position} style={styles.control}>
            <Star
              fill={
                value >= position ? 1 : value >= half ? reviewStars.step : 0
              }
            />
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={styles.targets}
            >
              <Pressable
                testID={`review-star-${half}`}
                style={styles.half}
                disabled={disabled}
                onPress={() => onChange(half)}
              />
              <Pressable
                testID={`review-star-${position}`}
                style={styles.half}
                disabled={disabled}
                onPress={() => onChange(position)}
              />
            </View>
          </View>
        ) : (
          <Star
            key={position}
            fill={value >= position ? 1 : value >= half ? reviewStars.step : 0}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.xs, alignItems: 'center' },
  control: {
    flex: 1,
    minHeight: sizes.controlMedium,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyph: {
    fontSize: sizes.iconMedium,
    width: sizes.iconMedium,
    textAlign: 'center',
    includeFontPadding: false,
  },
  fill: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  targets: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
  half: { flex: 1 },
});
