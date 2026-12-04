import Slider from '@expo/ui/community/slider';
import { View } from 'react-native';

export type NativeRadiusSliderProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  tint: string;
  onChange: (value: number) => void;
  onCommit: () => void;
};

export function NativeRadiusSlider({
  label,
  value,
  min,
  max,
  disabled,
  tint,
  onChange,
  onCommit,
}: NativeRadiusSliderProps) {
  return (
    <View accessibilityLabel={label}>
      <Slider
        value={value}
        minimumValue={min}
        maximumValue={max}
        disabled={disabled}
        minimumTrackTintColor={tint}
        onValueChange={(next) => {
          onChange(next);
          onCommit();
        }}
      />
    </View>
  );
}
