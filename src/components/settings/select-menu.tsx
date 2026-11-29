import { View } from 'react-native';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@todex/beui/beui/components/select';

export type SelectOption<T extends string> = { id: T; label: string };

/**
 * A single-choice select on beUI's Select: a trigger naming the current
 * choice that unfolds into the options, the chosen one checked (the
 * desktop's `Select` in a settings row).
 */
export function SelectMenu<T extends string>({ label, value, options, onChange, isDisabled, className }: {
  /** Accessibility label of the trigger. */
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  isDisabled?: boolean;
  className?: string;
}) {
  return (
    <Select
      value={value}
      disabled={isDisabled}
      onValueChange={(next) => {
        const picked = options.find((option) => option.id === next);
        if (picked && picked.id !== value) onChange(picked.id);
      }}
    >
      {/* beUI stretches the trigger across its parent; this box keeps it centred in a settings row. */}
      <View className="self-center">
        <SelectTrigger accessibilityLabel={label} className={`min-w-36 max-w-56 ${className ?? ''}`}>
          <SelectValue />
        </SelectTrigger>
      </View>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
