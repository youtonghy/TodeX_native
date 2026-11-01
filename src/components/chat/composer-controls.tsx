import { ClipboardPasteButton, type PasteEventPayload } from 'expo-clipboard';
import { Button, Menu, useThemeColor } from 'heroui-native';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { View, type PressableProps } from 'react-native';
import { useT } from '../../i18n';
import { systemPasteAvailable } from '../../platform/attachments';
import { Icon } from '../icon';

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
  return (
    <Menu>
      <Menu.Trigger asChild isDisabled={isDisabled || fixed}>
        <ComposerControl label={`${title}: ${label}`} isDisabled={isDisabled}>
          {icon}
        </ComposerControl>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Overlay />
        <Menu.Content presentation="popover" placement="top" align="start" width={240}>
          <Menu.Label>{title}</Menu.Label>
          <Menu.Group
            selectionMode="single"
            selectedKeys={value ? [value] : []}
            onSelectionChange={(keys) => {
              const picked = options.find((option) => keys.has(option.id));
              if (picked) onChange(picked.id);
            }}
          >
            {options.map((option) => (
              <Menu.Item key={option.id} id={option.id}>
                <Menu.ItemIndicator />
                <View className="flex-1">
                  <Menu.ItemTitle>{option.label}</Menu.ItemTitle>
                </View>
              </Menu.Item>
            ))}
          </Menu.Group>
        </Menu.Content>
      </Menu.Portal>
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
    <Button {...props} size="sm" variant="ghost" isIconOnly className="rounded-full" accessibilityLabel={label} isDisabled={isDisabled}>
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
  const [surface, foreground] = useThemeColor(['default', 'default-foreground']);
  const items: { kind: AttachKind; icon: IconName; label: string }[] = [
    { kind: 'photos', icon: 'images-outline', label: t('chat.attachPhotos') },
    { kind: 'files', icon: 'document-outline', label: t('chat.attachFiles') },
    ...(systemPasteAvailable ? [] : [{ kind: 'clipboard' as const, icon: 'clipboard-outline' as const, label: t('chat.attachClipboard') }]),
  ];
  return (
    <Menu isOpen={open} onOpenChange={setOpen}>
      <Menu.Trigger asChild isDisabled={isDisabled}>
        <Button size="sm" variant="secondary" isIconOnly className="me-1 rounded-full" accessibilityLabel={t('chat.addAttachment')} isDisabled={isDisabled}>
          <Icon name="attach" size={20} className="text-foreground" />
        </Button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Overlay />
        <Menu.Content presentation="popover" placement="top" align="start" width={220}>
          {items.map((item) => (
            <Menu.Item key={item.kind} onPress={() => onPick(item.kind)}>
              <Icon name={item.icon} size={18} className="text-foreground" />
              <Menu.ItemTitle>{item.label}</Menu.ItemTitle>
            </Menu.Item>
          ))}
          {systemPasteAvailable ? (
            <View className="px-2 py-1.5">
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
            </View>
          ) : null}
        </Menu.Content>
      </Menu.Portal>
    </Menu>
  );
}
