import { ClipboardPasteButton, type PasteEventPayload } from 'expo-clipboard';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, View, type PressableProps } from 'react-native';
import { useT } from '../../i18n';
import { systemPasteAvailable } from '../../platform/attachments';
import { cx } from '../../utils/cx';
import { Icon } from '../icon';
import { Menu, MenuItem, MenuItemLabel, MenuSeparator } from '../ui/menu';
import { Text } from '../ui/text';
import { useThemeColors } from '../use-theme-colors';

type IconName = ComponentProps<typeof Icon>['name'];
export type MenuOption<T extends string> = { id: T; label: string };

/**
 * A compact BoardUI pill composer control (`ComposerSelect` recipe) that
 * opens a single-choice menu; the menu heading and its checked row name the
 * value. With one option (or none) there is nothing to pick.
 */
export function OptionMenu<T extends string>({ icon, title, label, options, value, onChange, isDisabled }: {
  icon: ReactNode;
  /** Menu heading and the chip's accessibility label. */
  title: string;
  label: string;
  options: readonly MenuOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  isDisabled?: boolean;
}) {
  const fixed = options.length < 2;
  const content = (
    <>
      {icon}
      <Text variant="caption-1" weight="medium" tone="secondary" numberOfLines={1} className="max-w-28">{label}</Text>
      {!isDisabled && !fixed ? <Icon name="chevron-down" size={12} className="text-foreground-icon-tertiary" /> : null}
    </>
  );
  // With nothing to pick the control only names the value.
  if (isDisabled || fixed) {
    return (
      <ComposerControl label={`${title}: ${label}`} isDisabled>
        {content}
      </ComposerControl>
    );
  }
  return (
    <Menu
      placement="top left"
      selectionMode="single"
      selectedKeys={value ? new Set([value]) : new Set()}
      onSelectionChange={(keys) => {
        if (keys === 'all') return;
        const picked = options.find((option) => keys.has(option.id));
        if (picked) onChange(picked.id);
      }}
      className="w-60 rounded-2-5xl p-1.5 shadow-dropdown"
      trigger={(triggerProps) => (
        <ComposerControl {...triggerProps} label={`${title}: ${label}`}>
          {content}
        </ComposerControl>
      )}
    >
      <MenuItem key="title" textValue={title} disabled className="min-w-0 px-3 pt-2 pb-1 opacity-100">
        <Text variant="caption-1" weight="medium" tone="secondary">{title}</Text>
      </MenuItem>
      {options.map((option) => (
        <MenuItem key={option.id} textValue={option.label} className="min-w-0 gap-2 px-3 py-2">
          <View className="size-4 items-center justify-center">
            {option.id === value ? <Icon name="checkmark" size={16} className="text-accent-600" /> : null}
          </View>
          <MenuItemLabel className="flex-1 text-body-2-regular text-text-primary">{option.label}</MenuItemLabel>
        </MenuItem>
      ))}
    </Menu>
  );
}

/** The BoardUI secondary pill button shared by the composer's toolbar controls. */
export function ComposerControl({ label, isDisabled, className, children, ...props }: Omit<PressableProps, 'children' | 'style' | 'disabled'> & {
  label: string;
  isDisabled?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Pressable
      {...props}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(isDisabled) }}
      className={cx(
        'min-h-8 flex-row items-center gap-1.5 rounded-full bg-background-secondary-default px-2.5 py-1 active:bg-background-secondary-hover web:hover:bg-background-secondary-hover',
        isDisabled && 'opacity-50',
        className
      )}
    >
      {children}
    </Pressable>
  );
}

export type AttachKind = 'photos' | 'files' | 'clipboard';

/**
 * The attachment pill button: photo library, files, or the clipboard. On iOS the
 * clipboard row is the system Paste control, which pastes without a
 * permission prompt.
 */
export function AttachMenu({ onPick, onPaste, isDisabled }: {
  onPick: (kind: AttachKind) => void;
  onPaste: (payload: PasteEventPayload) => void;
  isDisabled?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [surface, foreground] = useThemeColors(['secondary', 'secondary-foreground']);
  const items: { kind: AttachKind; icon: IconName; label: string }[] = [
    { kind: 'photos', icon: 'images-outline', label: t('chat.attachPhotos') },
    { kind: 'files', icon: 'document-outline', label: t('chat.attachFiles') },
    ...(systemPasteAvailable ? [] : [{ kind: 'clipboard' as const, icon: 'clipboard-outline' as const, label: t('chat.attachClipboard') }]),
  ];
  return (
    <Menu
      isOpen={open}
      onOpen={() => setOpen(true)}
      onClose={() => setOpen(false)}
      placement="top left"
      className="w-56 rounded-2-5xl p-1.5 shadow-dropdown"
      trigger={(triggerProps) => (
        <Pressable
          {...triggerProps}
          disabled={isDisabled}
          accessibilityRole="button"
          accessibilityLabel={t('chat.addAttachment')}
          accessibilityState={{ expanded: triggerProps.accessibilityState.expanded, disabled: Boolean(isDisabled) }}
          className={cx(
            'size-8 items-center justify-center rounded-full bg-background-secondary-default active:bg-background-secondary-hover web:hover:bg-background-secondary-hover',
            isDisabled && 'opacity-40'
          )}
        >
          <Icon name="add" size={18} className="text-foreground-icon-primary" />
        </Pressable>
      )}
    >
      {items.map((item) => (
        <MenuItem key={item.kind} textValue={item.label} onPress={() => onPick(item.kind)} className="min-w-0 gap-2.5 px-3 py-2">
          <Icon name={item.icon} size={17} className="text-foreground-icon-secondary" />
          <MenuItemLabel className="text-body-2-regular">{item.label}</MenuItemLabel>
        </MenuItem>
      ))}
      {systemPasteAvailable ? <MenuSeparator key="separator" className="my-1" /> : null}
      {systemPasteAvailable ? (
        // The system Paste control takes its own taps; the row only holds it, and the menu closes once it pastes.
        <MenuItem key="paste" textValue={t('chat.attachClipboard')} closeOnSelect={false} className="min-w-0 px-2 py-1.5 active:bg-transparent">
          <ClipboardPasteButton
            style={{ height: 40, width: 188 }}
            backgroundColor={surface}
            foregroundColor={foreground}
            cornerStyle="medium"
            acceptedContentTypes={['plain-text', 'image']}
            imageOptions={{ format: 'png' }}
            onPress={(payload) => {
              setOpen(false);
              onPaste(payload);
            }}
          />
        </MenuItem>
      ) : null}
    </Menu>
  );
}
