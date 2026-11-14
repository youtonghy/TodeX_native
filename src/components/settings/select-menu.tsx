import { Pressable, View } from 'react-native';
import { cx } from '../../utils/cx';
import { Icon } from '../icon';
import { Menu, MenuItem, MenuItemLabel } from '../ui/menu';
import { Text } from '../ui/text';

export type SelectOption<T extends string> = { id: T; label: string };

/**
 * A BoardUI compact single-choice select: a pill/rounded trigger naming the
 * current choice, opening the options with the chosen one checked (`SettingsSelect` recipe).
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
        <Pressable
          {...triggerProps}
          disabled={isDisabled}
          accessibilityRole="button"
          accessibilityLabel={`${label}: ${current}`}
          accessibilityState={{ expanded: triggerProps.accessibilityState.expanded, disabled: Boolean(isDisabled) }}
          className={cx(
            'h-8 max-w-48 flex-row items-center gap-1.5 rounded-lg border border-border-button-default bg-background-primary-default px-2.5 shadow-2xs active:bg-background-secondary-hover web:hover:bg-background-secondary-hover',
            isDisabled && 'opacity-40',
            className
          )}
        >
          <Text variant="body-2" weight="medium" numberOfLines={1} className="shrink">
            {current}
          </Text>
          <Icon name="chevron-down" size={14} className="shrink-0 text-foreground-icon-secondary" />
        </Pressable>
      )}
    >
      {options.map((option) => (
        <MenuItem key={option.id} textValue={option.label} className="min-w-0 gap-2 px-3 py-2">
          <View className="size-4 items-center justify-center">
            {option.id === value ? <Icon name="checkmark" size={16} className="text-accent-600" /> : null}
          </View>
          <MenuItemLabel className="flex-1 text-body-2-regular" numberOfLines={1}>{option.label}</MenuItemLabel>
        </MenuItem>
      ))}
    </Menu>
  );
}
