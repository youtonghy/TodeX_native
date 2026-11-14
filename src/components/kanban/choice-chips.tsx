import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Button, ButtonText } from '../ui/button';

/** A single choice among a few options, as a wrapping row of buttons (the selected one filled). */
export function ChoiceChips<T extends string>({ value, options, onChange, label }: {
  value: T;
  options: readonly { id: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  /** Names the group for assistive technology. */
  label: string;
}) {
  return (
    <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((option) => (
        <Button
          key={option.id}
          size="sm"
          variant={option.id === value ? 'primary' : 'secondary'}
          accessibilityRole="radio"
          accessibilityState={{ checked: option.id === value }}
          onPress={() => onChange(option.id)}
        >
          {option.icon}
          <ButtonText numberOfLines={1}>{option.label}</ButtonText>
        </Button>
      ))}
    </View>
  );
}
