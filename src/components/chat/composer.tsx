import type { PasteEventPayload } from 'expo-clipboard';
import { Button, TextArea } from 'heroui-native';
import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useT } from '../../i18n';
import type { ComposerAttachment } from '../../session/uploads';
import { Icon } from '../icon';
import { AttachmentStrip } from './attachment-strip';
import { AttachMenu, type AttachKind } from './composer-controls';

/**
 * Message input with its attachments above it and the toolbar below (attach,
 * then the agent / model / permission / mode chips, then send or stop), laid
 * out after the desktop's composer. No queueing while a turn runs.
 */
export function Composer({
  value, onChange, onSend, onStop, running, sending, disabled, canSend,
  attachments, canAttach, onAttach, onPaste, onRetryAttachment, onRemoveAttachment, controls,
}: {
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  running: boolean;
  sending: boolean;
  disabled: boolean;
  canSend: boolean;
  attachments: readonly ComposerAttachment[];
  canAttach: boolean;
  onAttach: (kind: AttachKind) => void;
  onPaste: (payload: PasteEventPayload) => void;
  onRetryAttachment: (id: string) => void;
  onRemoveAttachment: (id: string) => void;
  /** Toolbar chips (agent, model, permission, mode). */
  controls: ReactNode;
}) {
  const t = useT();
  return (
    <View className="gap-2 border-t border-border bg-background px-3 pb-3 pt-2">
      <AttachmentStrip items={attachments} onRetry={onRetryAttachment} onRemove={onRemoveAttachment} />
      <TextArea
        className="h-auto max-h-40 min-h-11"
        value={value}
        onChangeText={onChange}
        placeholder={t('chat.placeholder')}
        editable={!disabled}
        numberOfLines={1}
      />
      <View className="flex-row items-center gap-2">
        <AttachMenu onPick={onAttach} onPaste={onPaste} isDisabled={disabled || !canAttach} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" className="flex-1" contentContainerClassName="items-center gap-2">
          {controls}
        </ScrollView>
        {running ? (
          <Button size="sm" isIconOnly variant="danger-soft" accessibilityLabel={t('chat.stop')} onPress={onStop}>
            <Icon name="stop" size={16} className="text-danger" />
          </Button>
        ) : (
          <Button size="sm" isIconOnly accessibilityLabel={t('chat.send')} isDisabled={disabled || sending || !canSend} onPress={onSend}>
            <Icon name="arrow-up" size={18} className="text-accent-foreground" />
          </Button>
        )}
      </View>
    </View>
  );
}
