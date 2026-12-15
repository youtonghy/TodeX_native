import { type ReactNode } from 'react';
import { Pressable, type PressableProps } from 'react-native';
import { ButtonRoot } from '@todex/beui/beui/components/button';
import { StopGlyph } from '@todex/beui/beui/primitives/agent-icons';
import { useT } from '../../i18n';
import { Icon } from '../icon';
import { Spinner } from '../spinner';
import { useThemeColors } from '../use-theme-colors';

/** The round, icon-only button the composer's toolbar controls share. */
export function ComposerControl({ label, isDisabled, children, ...props }: Omit<PressableProps, 'children' | 'style' | 'disabled'> & {
  label: string;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <ButtonRoot {...props} size="icon" variant="ghost" className="size-9 rounded-full" accessibilityLabel={label} disabled={isDisabled}>
      {children}
    </ButtonRoot>
  );
}

export type AttachKind = 'photos' | 'files' | 'clipboard';

/** The + button that opens the attachment picker sheet. */
export function AttachButton({ onPress, isDisabled }: {
  onPress: () => void;
  isDisabled?: boolean;
}) {
  const t = useT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('chat.addAttachment')}
      disabled={isDisabled}
      hitSlop={4}
      onPress={onPress}
      className={`size-10 items-center justify-center rounded-full bg-foreground/10 active:bg-foreground/20 ${isDisabled ? 'opacity-50' : ''}`}
    >
      <Icon name="add" size={22} className="text-foreground" />
    </Pressable>
  );
}

/** The round stop button beside send while a conversation or background task is running. */
export function StopButton({ label, stopping = false, onPress }: {
  label: string;
  stopping?: boolean;
  onPress: () => void;
}) {
  const [foreground] = useThemeColors(['foreground']);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: stopping, busy: stopping }}
      disabled={stopping}
      hitSlop={4}
      onPress={onPress}
      className={`size-10 items-center justify-center rounded-full border border-border-strong bg-surface active:opacity-75 ${stopping ? 'opacity-70' : ''}`}
    >
      {stopping ? <Spinner size={16} colorClassName="text-foreground" /> : <StopGlyph size={12} color={foreground} />}
    </Pressable>
  );
}
