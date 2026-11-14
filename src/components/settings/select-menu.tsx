import { View } from 'react-native';
import { Icon } from '../icon';
import { Button, ButtonText } from '../ui/button';
import { Menu, MenuItem, MenuItemLabel } from '../ui/menu';

export type SelectOption<T extends string> = { id: T; label: string };

/**
 * A single-choice select on gluestack's Menu: a button naming the current
 * choice, opening the options with the chosen one checked (the desktop's
 * `Select` in a settings row).
 */
export function SelectMenu<T extends string>({ label, value, options, onChange, isDisabled, className }: {
  /** Accessibility label of the button. */
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  isDisabled?: boolean;
  className?: string;
}) {
  const current = options.find((option) => option.id === value)?.label ?? value;
  return (
    <Menu
      placement="bottom right"
      selectionMode="single"
      selectedKeys={new Set([value])}
      onSelectionChange={(keys) => {
        if (keys === 'all') return;
        const picked = options.find((option) => keys.has(option.id));
        if (picked && picked.id !== value) onChange(picked.id);
      }}
      className="max-w-72 min-w-44"
      trigger={(triggerProps) => (
        <Button
          {...triggerProps}
          size="sm"
          variant="outline"
          isDisabled={isDisabled}
          accessibilityLabel={`${label}: ${current}`}
          className={`max-w-48 gap-1 ${className ?? ''}`}
        >
          <ButtonText numberOfLines={1} className="shrink">{current}</ButtonText>
          <Icon name="chevron-down" size={14} className="text-muted-foreground" />
        </Button>
      )}
    >
      {options.map((option) => (
        <MenuItem key={option.id} textValue={option.label} className="min-w-0 gap-2 px-3 py-2.5">
          <View className="size-4 items-center justify-center">
            {option.id === value ? <Icon name="checkmark" size={16} className="text-foreground" /> : null}
          </View>
          <MenuItemLabel className="flex-1 text-sm" numberOfLines={1}>{option.label}</MenuItemLabel>
        </MenuItem>
      ))}
    </Menu>
  );
}
