import { requireOptionalNativeModule } from 'expo';
import type { PasteEventPayload } from 'expo-clipboard';
import { TextInputWrapper, type PasteEventPayload as InputPasteEvent } from 'expo-paste-input';
import type { ReactNode } from 'react';
import { Platform, View, type TextInputKeyPressEvent, type TextInputSelectionChangeEvent } from 'react-native';
import { ComposerKeys } from '../../../modules/composer-keys';
import { useT } from '../../i18n';
import type { ComposerAttachment } from '../../session/uploads';
import { Icon } from '../icon';
import { Button } from '../ui/button';
import { Textarea, TextareaInput } from '../ui/textarea';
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
 * Message input in the desktop's composer card: attachments and the prompt
 * on top, the toolbar below (attach, then the icon-only agent / model /
 * permission / mode controls, then stop while a turn runs, and send). No queueing while a turn runs. With a
 * hardware keyboard Return sends and Shift+Return starts a new line; the
 * on-screen keyboard's Return starts a new line. Images pasted into the
 * input become attachments. `suggestions` (the `@` / `/` menu) sits above
 * the input; while it shows, `onReturn` may take the Return key instead.
 */
export function Composer({
  value, onChange, onSend, onStop, running, sending, disabled, canSend,
  attachments, canAttach, onAttach, onPaste, onPasteImages, onRetryAttachment, onRemoveAttachment, controls,
  selection, onSelectionChange, suggestions, onReturn, skills,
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
  /** Toolbar controls (agent, model, permission, mode). */
  controls: ReactNode;
  /** Moves the caret once (after a suggestion was inserted); otherwise the input owns it. */
  selection?: { start: number; end: number };
  onSelectionChange: (selection: { start: number; end: number }) => void;
  suggestions?: ReactNode;
  /** Return with a hardware keyboard; true when it was handled (a suggestion picked). */
  onReturn?: () => boolean;
  /** Skills attached to the next prompt, shown with the attachments. */
  skills?: ReactNode;
}) {
  const t = useT();
  const submit = () => {
    if (onReturn?.()) return;
    if (!running && !disabled && !sending && canSend) onSend();
  };
  const input = (
    <Textarea className="h-auto max-h-48 min-h-10 rounded-none border-0 bg-transparent dark:bg-transparent">
      <TextareaInput
        className="p-0 text-body-regular"
        scrollEnabled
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
    </Textarea>
  );
  const canSendNow = !running && !disabled && !sending && canSend;
  return (
    <View className="gap-2 bg-background-full px-3 pt-1 pb-3">
      {suggestions}
      {/* The desktop's BoardUI composer card: the prompt on top, pill controls and action under it. */}
      <View className="gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-3 shadow-dropdown">
        <AttachmentStrip items={attachments} onRetry={onRetryAttachment} onRemove={onRemoveAttachment} />
        {skills}
        <View className="px-1 pt-1">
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
        </View>
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
            <AttachMenu onPick={onAttach} onPaste={onPaste} isDisabled={disabled || !canAttach} />
            {controls}
          </View>
          <View className="shrink-0 flex-row items-center gap-2">
            {running ? (
              <Button size="icon" variant="danger" className="size-8 min-h-8 min-w-8 rounded-full" accessibilityLabel={t('chat.stop')} onPress={onStop}>
                <Icon name="stop" size={14} className="text-white" />
              </Button>
            ) : null}
            <Button size="icon" variant="primary" className="size-8 min-h-8 min-w-8 rounded-full" accessibilityLabel={t('chat.send')} isDisabled={!canSendNow} onPress={onSend}>
              <Icon name="arrow-up" size={18} className={canSendNow ? 'text-white' : 'text-button-primary-disabled-foreground'} />
            </Button>
          </View>
        </View>
      </View>
    </View>
  );
}
