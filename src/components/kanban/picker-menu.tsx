import type { ComponentProps } from 'react';
import { Icon, iconSource } from '../icon';
import { Menu, MenuContent, MenuRadioGroup, MenuRadioItem } from '@todex/beui/beui/components/menu';
import { MenuButton } from '../menu-button';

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
    <Menu>
        <MenuButton size="sm" variant={active ? 'secondary' : 'outline'} className="max-w-56" accessibilityLabel={`${title}: ${label}`} startIcon={iconSource(icon)} endIcon={iconSource('chevron-down')} numberOfLines={1}>{label}</MenuButton>
      <MenuContent width={260}>
        <MenuRadioGroup value={value} onValueChange={(next) => { const picked = options.find((option) => option.id === next); if (picked) onChange(picked.id); }}>
          {options.map((option) => <MenuRadioItem key={option.id} value={option.id}>{option.label}</MenuRadioItem>)}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}
