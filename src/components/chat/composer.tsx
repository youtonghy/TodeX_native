import { requireOptionalNativeModule } from 'expo';
import type { PasteEventPayload } from 'expo-clipboard';
import { TextInputWrapper, type PasteEventPayload as InputPasteEvent } from 'expo-paste-input';
import { Button, TextArea } from 'heroui-native';
import type { ReactNode } from 'react';
import { Platform, ScrollView, View, type TextInputKeyPressEvent, type TextInputSelectionChangeEvent } from 'react-native';
import { ComposerKeys } from '../../../modules/composer-keys';
import { useT } from '../../i18n';
import type { ComposerAttachment } from '../../session/uploads';
import { Icon } from '../icon';
import { AttachmentStrip } from './attachment-strip';
import { AttachMenu, type AttachKind } from './composer-controls';

/** A build made before expo-paste-input was added has no native view; the input then takes text only. */
const inputPasteAvailable = Platform.OS !== 'web' && requireOptionalNativeModule('ExpoPasteInput') != null;

/** Web's Return: sends unless Shift is held or an input method is composing (react-native-web passes the DOM key event). */
function webReturnSends(event: TextInputKeyPressEvent): boolean {
  const native: TextInputKeyPressEvent['nativeEvent'] & { shiftKey?: boolean; isComposing?: boolean; keyCode?: number } = event.nativeEvent;
  return native.key === 'Enter' && !native.shiftKey && !native.isComposing && native.keyCode !== 229;
}

/**
 * Message input with its attachments above it and the toolbar below (attach,
 * then the agent / model / permission / mode chips, then send or stop), laid
 * out after the desktop's composer. No queueing while a turn runs. With a
 * hardware keyboard Return sends and Shift+Return starts a new line; the
 * on-screen keyboard's Return starts a new line. Images pasted into the
 * input become attachments. `suggestions` (the `@` / `/` menu) sits above
 * the input; while it shows, `onReturn` may take the Return key instead.
 */
export function Composer({
  value, onChange, onSend, onStop, running, sending, disabled, canSend,
  attachments, canAttach, onAttach, onPaste, onPasteImages, onRetryAttachment, onRemoveAttachment, controls,
  selection, onSelectionChange, suggestions, onReturn,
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
  /** Images pasted into the text input, as temporary file URIs. */
  onPasteImages: (uris: string[]) => void;
  onRetryAttachment: (id: string) => void;
  onRemoveAttachment: (id: string) => void;
  /** Toolbar chips (agent, model, permission, mode). */
  controls: ReactNode;
  /** Moves the caret once (after a suggestion was inserted); otherwise the input owns it. */
  selection?: { start: number; end: number };
  onSelectionChange: (selection: { start: number; end: number }) => void;
  suggestions?: ReactNode;
  /** Return with a hardware keyboard; true when it was handled (a suggestion picked). */
  onReturn?: () => boolean;
}) {
  const t = useT();
  const submit = () => {
    if (onReturn?.()) return;
    if (!running && !disabled && !sending && canSend) onSend();
  };
  const input = (
    <TextArea
      className="h-auto max-h-40 min-h-11"
      value={value}
      onChangeText={onChange}
      placeholder={t('chat.placeholder')}
      editable={!disabled}
      numberOfLines={1}
      selection={selection}
      onSelectionChange={(event: TextInputSelectionChangeEvent) => onSelectionChange(event.nativeEvent.selection)}
      onKeyPress={Platform.OS === 'web' ? (event) => {
        if (!webReturnSends(event)) return;
        event.preventDefault();
        submit();
      } : undefined}
    />
  );
  return (
    <View className="gap-2 border-t border-border bg-background px-3 pb-3 pt-2">
      <AttachmentStrip items={attachments} onRetry={onRetryAttachment} onRemove={onRemoveAttachment} />
      {suggestions}
      <ComposerKeys onSubmit={submit}>
        {inputPasteAvailable ? (
          <TextInputWrapper
            onPaste={(payload: InputPasteEvent) => {
              // Text is already in the input; only images need handling.
              if (payload.type === 'images' && payload.uris.length && canAttach && !disabled) onPasteImages(payload.uris);
            }}
          >
            {input}
          </TextInputWrapper>
        ) : input}
      </ComposerKeys>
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
