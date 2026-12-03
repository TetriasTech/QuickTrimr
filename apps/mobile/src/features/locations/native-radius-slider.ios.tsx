import { Host, Slider } from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  disabled as disable,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useRef } from 'react';

import type { NativeRadiusSliderProps } from './native-radius-slider';

export function NativeRadiusSlider(props: NativeRadiusSliderProps) {
  const editing = useRef(false);
  return (
    <Host matchContents={{ vertical: true }}>
      <Slider
        value={props.value}
        min={props.min}
        max={props.max}
        modifiers={[
          accessibilityLabel(props.label),
          tint(props.tint),
          disable(props.disabled),
        ]}
        onValueChange={(next) => {
          props.onChange(next);
          if (!editing.current) props.onCommit();
        }}
        onEditingChanged={(active) => {
          editing.current = active;
          if (!active) props.onCommit();
        }}
      />
    </Host>
  );
}
