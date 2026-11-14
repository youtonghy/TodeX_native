import { ClipboardPasteButton, type PasteEventPayload } from 'expo-clipboard';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { View, type PressableProps } from 'react-native';
import { useT } from '../../i18n';
import { systemPasteAvailable } from '../../platform/attachments';
import { Icon } from '../icon';
import { Button } from '../ui/button';
import { Menu, MenuItem, MenuItemLabel, MenuSeparator } from '../ui/menu';
import { Text } from '../ui/text';
import { useThemeColors } from '../use-theme-colors';

type IconName = ComponentProps<typeof Icon>['name'];
export type MenuOption<T extends string> = { id: T; label: string };

/**
 * An icon-only composer control (the desktop's `ComposerSelect` at rest) that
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
  const control = (
    <ComposerControl label={`${title}: ${label}`} isDisabled={isDisabled || fixed}>
      {icon}
    </ComposerControl>
  );
  // With nothing to pick the control only names the value.
  if (isDisabled || fixed) return control;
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
      className="w-60"
      trigger={(triggerProps) => (
        <ComposerControl {...triggerProps} label={`${title}: ${label}`}>
          {icon}
        </ComposerControl>
      )}
    >
      <MenuItem key="title" textValue={title} disabled className="min-w-0 px-3 pb-1 pt-2 data-[disabled=true]:opacity-100">
        <Text size="xs" className="font-medium text-muted-foreground">{title}</Text>
      </MenuItem>
      {options.map((option) => (
        <MenuItem key={option.id} textValue={option.label} className="min-w-0 gap-2 px-3 py-2.5">
          <View className="size-4 items-center justify-center">
            {option.id === value ? <Icon name="checkmark" size={16} className="text-foreground" /> : null}
          </View>
          <MenuItemLabel className="flex-1 text-sm">{option.label}</MenuItemLabel>
        </MenuItem>
      ))}
    </Menu>
  );
}

/** The round, icon-only button the composer's toolbar controls share. */
export function ComposerControl({ label, isDisabled, children, ...props }: Omit<PressableProps, 'children' | 'style' | 'disabled'> & {
  label: string;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <Button {...props} size="icon" variant="ghost" className="rounded-full" accessibilityLabel={label} isDisabled={isDisabled}>
      {children}
    </Button>
  );
}

export type AttachKind = 'photos' | 'files' | 'clipboard';

/**
 * The paperclip button: photo library, files, or the clipboard. On iOS the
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
      className="w-56"
      trigger={(triggerProps) => (
        <Button {...triggerProps} size="icon" variant="secondary" className="me-1 rounded-full" accessibilityLabel={t('chat.addAttachment')} isDisabled={isDisabled}>
          <Icon name="attach" size={20} className="text-foreground" />
        </Button>
      )}
    >
      {items.map((item) => (
        <MenuItem key={item.kind} textValue={item.label} onPress={() => onPick(item.kind)} className="min-w-0 gap-2.5 px-3 py-2.5">
          <Icon name={item.icon} size={18} className="text-foreground" />
          <MenuItemLabel className="text-sm">{item.label}</MenuItemLabel>
        </MenuItem>
      ))}
      {systemPasteAvailable ? <MenuSeparator key="separator" className="my-1" /> : null}
      {systemPasteAvailable ? (
        // The system Paste control takes its own taps; the row only holds it, and the menu closes once it pastes.
        <MenuItem key="paste" textValue={t('chat.attachClipboard')} closeOnSelect={false} className="min-w-0 px-2 py-1.5 data-[active=true]:bg-transparent data-[hover=true]:bg-transparent">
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
