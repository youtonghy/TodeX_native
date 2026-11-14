import type { ComponentProps } from 'react';
import { View } from 'react-native';
import { Icon } from '../icon';
import { Button, ButtonText } from '../ui/button';
import { Menu, MenuItem, MenuItemLabel } from '../ui/menu';

/**
 * A labelled toolbar button (the desktop board's toolbar dropdowns) that
 * opens a single-choice menu; the checked row is the value.
 */
export function PickerMenu<T extends string>({ icon, title, value, options, onChange, active = false }: {
  icon: ComponentProps<typeof Icon>['name'];
  /** The accessibility label's subject, e.g. "Sort". */
  title: string;
  value: T;
  options: readonly { id: T; label: string }[];
  onChange: (value: T) => void;
  /** Marks a value that is not the default (a filter or sort in effect). */
  active?: boolean;
}) {
  const label = options.find((option) => option.id === value)?.label ?? '';
  return (
    <Menu
      placement="bottom left"
      className="max-w-72 min-w-48"
      trigger={(triggerProps) => (
        <Button {...triggerProps} size="sm" variant={active ? 'secondary' : 'outline'} className="max-w-56" accessibilityLabel={`${title}: ${label}`}>
          <Icon name={icon} size={14} className="text-foreground-icon-primary" />
          <ButtonText numberOfLines={1} className="shrink">{label}</ButtonText>
          <Icon name="chevron-down" size={12} className="text-foreground-icon-secondary" />
        </Button>
      )}
    >
      {options.map((option) => (
        <MenuItem key={option.id} textValue={option.label} onPress={() => onChange(option.id)} className="min-w-0 gap-2 px-3 py-2">
          <View className="size-4 items-center justify-center">
            {option.id === value ? <Icon name="checkmark" size={16} className="text-accent-600" /> : null}
          </View>
          <MenuItemLabel numberOfLines={1} className="flex-1 text-body-2-regular">{option.label}</MenuItemLabel>
        </MenuItem>
      ))}
    </Menu>
  );
}
