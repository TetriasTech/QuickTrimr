import DateTimePicker from '@expo/ui/community/datetime-picker';
import { Button, radius, sizes, spacing, useTheme } from '@quicktrimr/ui';
import { useState } from 'react';
import {
  Platform,
  Pressable,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

type PickerMode = 'date' | 'time';
const labels = { date: 'Date', time: 'Time' } as const;
const formatters = {
  date: new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }),
  time: new Intl.DateTimeFormat('en-AU', {
    hour: 'numeric',
    minute: '2-digit',
  }),
};

export function DateTimeFields({
  bounds,
  labelPrefix,
  testIdPrefix,
  hint,
  disabled = false,
  value,
  error,
  onChange,
}: {
  bounds: { minimum: number; maximum: number };
  labelPrefix: string;
  testIdPrefix: string;
  hint?: string;
  disabled?: boolean;
  value: string | null;
  error: string | null | undefined;
  onChange: (value: string) => void;
}) {
  const { brand, colors, typography } = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const [picker, setPicker] = useState<{
    mode: PickerMode;
    selection: Date;
  } | null>(null);
  const [partial, setPartial] = useState<{ date?: Date; time?: Date }>({});
  const minimumDate = new Date(bounds.minimum);
  const maximumDate = new Date(bounds.maximum);
  minimumDate.setHours(0, 0, 0, 0);
  maximumDate.setHours(23, 59, 59, 999);
  const committed = value ? new Date(value) : undefined;
  const ios = Platform.OS === 'ios';

  function apply(mode: PickerMode, selection: Date) {
    const date = mode === 'date' ? selection : (partial.date ?? committed);
    const time = mode === 'time' ? selection : (partial.time ?? committed);
    if (date && time) {
      const requested = new Date(date);
      requested.setHours(time.getHours(), time.getMinutes(), 0, 0);
      onChange(requested.toISOString());
      setPartial({});
    } else {
      setPartial({ [mode]: selection });
    }
    setPicker(null);
  }

  const control = picker ? (
    <DateTimePicker
      testID={`${testIdPrefix}-picker`}
      mode={picker.mode}
      disabled={disabled}
      display={
        ios ? (picker.mode === 'date' ? 'inline' : 'spinner') : 'default'
      }
      presentation={ios ? 'inline' : 'dialog'}
      style={ios ? { width: '100%' } : undefined}
      value={picker.selection}
      accentColor={colors.accent}
      themeVariant={
        colors.background === brand.palette.night ? 'dark' : 'light'
      }
      {...(picker.mode === 'date' ? { minimumDate, maximumDate } : {})}
      onDismiss={() => setPicker(null)}
      onValueChange={(_event, selection) => {
        if (ios) setPicker({ mode: picker.mode, selection });
        else apply(picker.mode, selection);
      }}
    />
  ) : null;

  return (
    <View style={{ gap: spacing.sm }}>
      <View
        style={{
          flexDirection: fontScale > 1.3 || width < 360 ? 'column' : 'row',
          gap: spacing.sm,
        }}
      >
        {(['date', 'time'] as const).map((mode) => {
          const selected = partial[mode] ?? committed;
          const text = selected
            ? formatters[mode].format(selected)
            : `Select ${mode}`;
          return (
            <View key={mode} style={{ flex: 1, gap: spacing.xs }}>
              <Text style={typography.caption}>{labels[mode]}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${labelPrefix} ${mode}, ${text}`}
                accessibilityState={{
                  expanded: picker?.mode === mode,
                  disabled,
                }}
                testID={`${testIdPrefix}-${mode}-field`}
                disabled={disabled}
                onPress={() => {
                  if (picker?.mode === mode) {
                    setPicker(null);
                    return;
                  }
                  const chosen = selected?.getTime() ?? bounds.minimum;
                  const selection =
                    mode === 'date'
                      ? Math.min(
                          Math.max(chosen, minimumDate.getTime()),
                          maximumDate.getTime(),
                        )
                      : chosen;
                  setPicker({ mode, selection: new Date(selection) });
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: spacing.xs,
                  minHeight: sizes.controlMedium,
                  paddingHorizontal: spacing.compact,
                  paddingVertical: spacing.sm,
                  backgroundColor: pressed
                    ? colors.surfaceMuted
                    : colors.surface,
                  borderColor: colors.inputBorder,
                  borderWidth: 1,
                  borderRadius: radius.sm,
                })}
              >
                <Text
                  style={[
                    typography.body,
                    {
                      flex: 1,
                      color: selected ? colors.text : colors.textMuted,
                    },
                  ]}
                >
                  {text}
                </Text>
                <Text style={typography.caption} importantForAccessibility="no">
                  ⌄
                </Text>
              </Pressable>
            </View>
          );
        })}
      </View>
      {hint ? <Text style={typography.caption}>{hint}</Text> : null}
      {value && error ? (
        <Text
          selectable
          accessibilityRole="alert"
          style={[typography.body, { color: colors.danger }]}
        >
          {error}
        </Text>
      ) : null}
      {ios && picker ? (
        <View style={{ gap: spacing.sm }}>
          {control}
          <View
            style={{
              flexDirection: 'row',
              gap: spacing.sm,
              justifyContent: 'flex-end',
            }}
          >
            <Button
              size="small"
              variant="ghost"
              label="Cancel"
              onPress={() => setPicker(null)}
            />
            <Button
              size="small"
              label="Done"
              disabled={disabled}
              onPress={() => apply(picker.mode, picker.selection)}
            />
          </View>
        </View>
      ) : (
        control
      )}
    </View>
  );
}
