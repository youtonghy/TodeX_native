import { ClipboardPasteButton, type PasteEventPayload } from 'expo-clipboard';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { View, type PressableProps } from 'react-native';
import { useT } from '../../i18n';
import { systemPasteAvailable } from '../../platform/attachments';
import { Icon, iconSource } from '../icon';
import { Menu, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from '../beui/beui/components/menu';
import { useThemeColors } from '../use-theme-colors';
import { ButtonRoot } from '../beui/beui/components/button';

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
  // With nothing to pick the control only names the value.
  if (isDisabled || fixed) {
    return (
      <ComposerControl label={`${title}: ${label}`} isDisabled>
        {icon}
      </ComposerControl>
    );
  }
  return (
    <Menu>
      <MenuTrigger accessibilityLabel={`${title}: ${label}`} className={CONTROL}>
        {icon}
      </MenuTrigger>
      <MenuContent side="top" width={240}>
        <MenuLabel>{title}</MenuLabel>
        <MenuRadioGroup
          value={value ?? undefined}
          onValueChange={(next) => {
            const picked = options.find((option) => option.id === next);
            if (picked) onChange(picked.id);
          }}
        >
          {options.map((option) => (
            <MenuRadioItem key={option.id} value={option.id}>{option.label}</MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuContent>
    </Menu>
  );
}

const CONTROL = 'h-8 w-8 items-center justify-center rounded-full active:bg-surface web:hover:bg-surface';

/** The round, icon-only button the composer's toolbar controls share. */
export function ComposerControl({ label, isDisabled, children, ...props }: Omit<PressableProps, 'children' | 'style' | 'disabled'> & {
  label: string;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <ButtonRoot {...props} size="icon" variant="ghost" className="rounded-full" accessibilityLabel={label} disabled={isDisabled}>
      {children}
    </ButtonRoot>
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
  const [surface, foreground] = useThemeColors(['surface', 'foreground']);
  const items: { kind: AttachKind; icon: IconName; label: string }[] = [
    { kind: 'photos', icon: 'images-outline', label: t('chat.attachPhotos') },
    { kind: 'files', icon: 'document-outline', label: t('chat.attachFiles') },
    ...(systemPasteAvailable ? [] : [{ kind: 'clipboard' as const, icon: 'clipboard-outline' as const, label: t('chat.attachClipboard') }]),
  ];
  return (
    <Menu open={open} onOpenChange={setOpen}>
      <MenuTrigger accessibilityLabel={t('chat.addAttachment')} disabled={isDisabled} className={`size-10 items-center justify-center rounded-full bg-foreground/10 active:bg-foreground/20 ${isDisabled ? 'opacity-50' : ''}`}>
        <Icon name="add" size={22} className="text-foreground" />
      </MenuTrigger>
      <MenuContent side="top" width={224}>
        {items.map((item) => (
          <MenuItem key={item.kind} icon={iconSource(item.icon)} onSelect={() => onPick(item.kind)}>{item.label}</MenuItem>
        ))}
        {systemPasteAvailable ? <MenuSeparator /> : null}
        {systemPasteAvailable ? (
          // The system Paste control takes its own taps; the row only holds it, and the menu closes once it pastes.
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
      </MenuContent>
    </Menu>
  );
}
