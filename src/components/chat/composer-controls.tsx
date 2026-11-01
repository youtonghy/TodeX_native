import { ClipboardPasteButton, type PasteEventPayload } from 'expo-clipboard';
import { Button, Chip, Menu, useThemeColor } from 'heroui-native';
import { useState, type ComponentProps } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { systemPasteAvailable } from '../../platform/attachments';
import { Icon } from '../icon';

type IconName = ComponentProps<typeof Icon>['name'];
export type MenuOption<T extends string> = { id: T; label: string };

/** A toolbar chip that opens a single-choice menu; with one option (or none) it only shows the value. */
export function OptionMenu<T extends string>({ icon, title, label, options, value, onChange, isDisabled }: {
  icon: IconName;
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
        <Chip size="sm" variant="secondary" accessibilityLabel={`${title}: ${label}`} className={isDisabled ? 'opacity-60' : undefined}>
          <Icon name={icon} size={12} className="text-muted" />
          <Chip.Label>{label}</Chip.Label>
          {fixed ? null : <Icon name="chevron-down" size={12} className="text-muted" />}
        </Chip>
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

export type AttachKind = 'photos' | 'files' | 'clipboard';

/**
 * The `+` button: photo library, files, or the clipboard. On iOS the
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
        <Button size="sm" variant="secondary" isIconOnly accessibilityLabel={t('chat.addAttachment')} isDisabled={isDisabled}>
          <Icon name="add" size={18} className="text-foreground" />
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
