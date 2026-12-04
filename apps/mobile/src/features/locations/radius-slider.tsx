import { spacing, useTheme } from '@quicktrimr/ui';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { NativeRadiusSlider } from './native-radius-slider';

export function RadiusSlider({
  label,
  min,
  max,
  value,
  onCommit,
  disabled = false,
  error,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onCommit: (value: number) => void;
  disabled?: boolean;
  error?: string | undefined;
}) {
  const { colors, typography } = useTheme();
  const initial = value >= min && value <= max ? value : min;
  const [preview, setPreview] = useState<{
    from: number;
    value: number;
  }>();
  const pending = useRef<number | undefined>(undefined);
  const displayed = preview?.from === initial ? preview.value : initial;

  return (
    <View style={{ gap: spacing.xs }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          gap: spacing.sm,
        }}
      >
        <Text style={[typography.subhead, { flexShrink: 1 }]}>{label}</Text>
        <Text style={[typography.subhead, { color: colors.accent }]}>
          {displayed} km
        </Text>
      </View>
      {min < max && (
        <>
          <NativeRadiusSlider
            label={label}
            value={initial}
            min={min}
            max={max}
            tint={colors.accent}
            disabled={disabled}
            onChange={(next) => {
              if (disabled) return;
              // Round slider movement for display, keeping saved values until edited.
              const rounded = Math.max(
                min,
                Math.min(max, Number(next.toFixed(2))),
              );
              pending.current = rounded;
              setPreview({ from: initial, value: rounded });
            }}
            onCommit={() => {
              const next = pending.current;
              pending.current = undefined;
              setPreview(undefined);
              if (!disabled && next !== undefined && next !== value)
                onCommit(next);
            }}
          />
          <View
            style={{ flexDirection: 'row', justifyContent: 'space-between' }}
          >
            <Text style={typography.caption}>{min} km</Text>
            <Text style={typography.caption}>{max} km</Text>
          </View>
        </>
      )}
      {error && (
        <Text
          accessibilityRole="alert"
          style={[typography.caption, { color: colors.danger }]}
        >
          {error}
        </Text>
      )}
    </View>
  );
}
