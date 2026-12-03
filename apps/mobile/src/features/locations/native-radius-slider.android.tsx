import { Host, Slider } from '@expo/ui/jetpack-compose';
import { View } from 'react-native';

import type { NativeRadiusSliderProps } from './native-radius-slider';

export function NativeRadiusSlider(props: NativeRadiusSliderProps) {
  return (
    <View accessibilityLabel={props.label}>
      <Host matchContents={{ vertical: true }}>
        <Slider
          value={props.value}
          min={props.min}
          max={props.max}
          enabled={!props.disabled}
          colors={{ activeTrackColor: props.tint, thumbColor: props.tint }}
          onValueChange={props.onChange}
          onValueChangeFinished={props.onCommit}
        />
      </Host>
    </View>
  );
}
