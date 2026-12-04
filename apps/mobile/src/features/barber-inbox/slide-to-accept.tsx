import { radius, spacing, useTheme } from '@quicktrimr/ui';
import { useRef, useState } from 'react';
import { ActivityIndicator, Animated, Text, View } from 'react-native';

import type { GestureResponderEvent } from 'react-native';

const thumbSize = 48;
const inset = spacing.xs;

export function SlideToAccept({
  serviceName,
  busy,
  disabled,
  onAccept,
}: {
  serviceName: string;
  busy: boolean;
  disabled: boolean;
  onAccept: () => void;
}) {
  const { colors, typography } = useTheme();
  const [width, setWidth] = useState(0);
  const offset = useRef(new Animated.Value(0)).current;
  const start = useRef<{ x: number; y: number } | null>(null);
  const travel = Math.max(0, width - thumbSize - 2 * inset);
  const unavailable = busy || disabled;

  function reset() {
    start.current = null;
    Animated.spring(offset, { toValue: 0, useNativeDriver: true }).start();
  }

  function release(event: GestureResponderEvent) {
    const origin = start.current;
    reset();
    if (!origin || unavailable || travel <= 0) return;
    const dx = event.nativeEvent.pageX - origin.x;
    const dy = event.nativeEvent.pageY - origin.y;
    if (dx >= travel - inset && dx > Math.abs(dy)) onAccept();
  }

  function activate() {
    if (!unavailable) onAccept();
  }

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={`Accept ${serviceName}`}
      accessibilityHint="Commits you to this appointment. Check the booking status before travelling."
      accessibilityState={{ disabled: unavailable, busy }}
      accessibilityActions={[{ name: 'activate', label: 'Accept request' }]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'activate') activate();
      }}
      onAccessibilityTap={activate}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{
        minHeight: thumbSize + 2 * inset,
        borderRadius: radius.full,
        backgroundColor: colors.accent,
        opacity: disabled && !busy ? 0.5 : 1,
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      <Text
        style={[
          typography.subhead,
          {
            color: colors.onAccent,
            textAlign: 'center',
            marginHorizontal: thumbSize + inset,
            paddingVertical: spacing.sm,
          },
        ]}
      >
        {busy ? 'Accepting…' : 'Slide to accept'}
      </Text>
      <Animated.View
        testID="accept-request-thumb"
        onStartShouldSetResponder={() => !unavailable && travel > inset}
        onResponderGrant={(event: GestureResponderEvent) => {
          offset.stopAnimation();
          offset.setValue(0);
          start.current = {
            x: event.nativeEvent.pageX,
            y: event.nativeEvent.pageY,
          };
        }}
        onResponderMove={(event: GestureResponderEvent) => {
          if (!start.current || unavailable) return;
          const dx = event.nativeEvent.pageX - start.current.x;
          offset.setValue(Math.max(0, Math.min(dx, travel)));
        }}
        onResponderRelease={release}
        onResponderTerminate={reset}
        style={{
          position: 'absolute',
          left: inset,
          top: inset,
          height: thumbSize,
          width: thumbSize,
          borderRadius: radius.full,
          backgroundColor: colors.onAccent,
          alignItems: 'center',
          justifyContent: 'center',
          transform: [{ translateX: offset }],
        }}
      >
        {busy ? (
          <ActivityIndicator color={colors.accent} />
        ) : (
          <Text style={[typography.headline, { color: colors.accent }]}>→</Text>
        )}
      </Animated.View>
    </View>
  );
}
