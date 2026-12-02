import { Pressable, View } from 'react-native';
import { BACKEND_LABEL_COLORS } from '../session/backends';
import { Icon } from './icon';

/**
 * The label colours as round swatches, the picked one checked (the desktop's
 * `SwatchPicker`): a backend's colour and a conversation's label.
 */
export function SwatchPicker({ label, value, onChange, disabled }: {
  label: string;
  value: string | null | undefined;
  onChange: (color: string) => void;
  disabled?: boolean;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} className="flex-row flex-wrap gap-3">
      {BACKEND_LABEL_COLORS.map((color) => (
        <Pressable
          key={color}
          accessibilityRole="radio"
          accessibilityLabel={color}
          accessibilityState={{ selected: color === value, disabled }}
          disabled={disabled}
          onPress={() => onChange(color)}
          className="size-8 items-center justify-center rounded-full"
          style={{ backgroundColor: color }}
        >
          {color === value ? <Icon name="checkmark" size={16} className="text-white" /> : null}
        </Pressable>
      ))}
    </View>
  );
}
