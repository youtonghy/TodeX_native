import { requireOptionalNativeModule } from 'expo';
import { TextInputWrapper, type PasteEventPayload as InputPasteEvent } from 'expo-paste-input';
import { useMemo, type ReactNode, type RefObject } from 'react';
import { Platform, StyleSheet, View, type TextInputKeyPressEvent, type TextInputSelectionChangeEvent, type ViewInstance } from 'react-native';
import { useUniwind } from 'uniwind';
import { ComposerKeys } from '../../../modules/composer-keys';
import { useT } from '../../i18n';
import { Button } from '@todex/beui/beui/components/button';
import { iconSource } from '../icon';
import type { ComposerAttachment } from '../../session/uploads';
import { AttachmentStrip } from './attachment-strip';
import { AttachMenu, type AttachKind } from './composer-controls';
import { PromptComposer, type PromptComposerCopy } from '@todex/beui/premium/blocks/prompt-composer';

/** A build made before expo-paste-input was added has no native view; the input then takes text only. */
const inputPasteAvailable = Platform.OS !== 'web' && requireOptionalNativeModule('ExpoPasteInput') != null;

/** Web's Return: sends unless Shift is held or an input method is composing (react-native-web passes the DOM key event). */
function webReturnSends(event: TextInputKeyPressEvent): boolean {
  const native: TextInputKeyPressEvent['nativeEvent'] & { shiftKey?: boolean; isComposing?: boolean; keyCode?: number } = event.nativeEvent;
  return native.key === 'Enter' && !native.shiftKey && !native.isComposing && native.keyCode !== 229;
}

/**
 * Message input on beUI Pro's prompt composer, with the desktop composer's
 * behaviour: a pill that opens into a card holding the attachments and skill
 * chips, the prompt, and the desktop's toolbar (attach, agent, model,
 * permission, mode; then the context ring, stop and send on the right). While a turn runs the action
 * button stops it when nothing is typed; with something typed it sends,
 * which queues the message until the turn ends (`ChatSession.send`), and a
 * stop button joins the toolbar. With a hardware keyboard Return
 * sends and Shift+Return starts a new line; the on-screen keyboard's Return
 * starts a new line. Images pasted into the input become attachments.
 * `suggestions` (the `@` / `/` menu) sits above it; while it shows,
 * `onReturn` may take the Return key instead.
 */
export function Composer({
  value, onChange, onSend, onStop, running, sending, disabled, canSend,
  attachments, canAttach, onAttach, onPasteImages, onRetryAttachment, onRemoveAttachment, onOpenAttachment, controls, trailing,
  selection, onSelectionChange, suggestions, onReturn, skills, onSendLongPress, sendHint, sendRef,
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
  /** Images pasted into the text input, as temporary file URIs. */
  onPasteImages: (uris: string[]) => void;
  onRetryAttachment: (id: string) => void;
  onRemoveAttachment: (id: string) => void;
  /** Opens an attachment's preview. */
  onOpenAttachment: (id: string) => void;
  /** Toolbar controls after the attachment menu, in the desktop's order (agent, model, permission, mode). */
  controls: ReactNode;
  /** Kept beside send whatever the width (the context ring); a stop button joins them while a queued message waits. */
  trailing?: ReactNode;
  /** Moves the caret once (after a suggestion was inserted); otherwise the input owns it. */
  selection?: { start: number; end: number };
  onSelectionChange: (selection: { start: number; end: number }) => void;
  suggestions?: ReactNode;
  /** Return with a hardware keyboard; true when it was handled (a suggestion picked). */
  onReturn?: () => boolean;
  /** Skills attached to the next prompt, shown with the attachments. */
  skills?: ReactNode;
  /** Holding send opens more ways to send (the send wheel), even with nothing typed. */
  onSendLongPress?: () => void;
  sendHint?: string;
  /** Wraps the send button, so the wheel can open around it. */
  sendRef?: RefObject<ViewInstance | null>;
}) {
  const t = useT();
  const { theme } = useUniwind();
  const submit = () => {
    if (onReturn?.()) return;
    if (!disabled && !sending && canSend) onSend();
  };
  const copy = useMemo<PromptComposerCopy>(() => ({
    // The pill holds one line; the open card has room for the whole hint.
    placeholder: t('chat.placeholderShort'),
    openPlaceholder: t('chat.placeholder'),
    commandPlaceholder: t('chat.placeholder'),
    field: t('chat.placeholder'),
    add: t('chat.addAttachment'),
    model: `${t('chat.selectModel')}: {model}`,
    send: t('chat.send'),
    stop: t('chat.stop'),
    // No voice mode or dictation here; the template only reads these for them.
    voiceMode: '', dictate: '', dictateHint: '', dictateCancel: '', dictateDone: '', listening: '',
    commands: '',
    removeCommand: '',
    removeAttachment: t('chat.removeAttachment', { name: '{label}' }),
    uploading: '',
  }), [t]);
  const hasExtras = attachments.length > 0 || Boolean(skills);
  return (
    <View className="gap-2 bg-background px-3 pb-3 pt-1">
      {suggestions}
      <PromptComposer
        value={value}
        onValueChange={onChange}
        copy={copy}
        commands={[]}
        onSubmit={submit}
        clearOnSubmit={false}
        loading={running && !canSend}
        onStop={onStop}
        keepOpen={hasExtras}
        sendDisabled={disabled || sending || !canSend}
        onSendLongPress={disabled ? undefined : onSendLongPress}
        sendHint={sendHint}
        sendRef={sendRef}
        addControl={<AttachMenu onPick={onAttach} isDisabled={disabled || !canAttach} />}
        toolbar={controls}
        trailing={running && canSend ? (
          <>
            {trailing}
            <Button size="icon" variant="ghost" accessibilityLabel={t('chat.stop')} onPress={onStop} icon={iconSource('stop-circle-outline')} />
          </>
        ) : trailing}
        accessory={hasExtras ? (
          <View className="gap-2 pb-1">
            <AttachmentStrip items={attachments} onRetry={onRetryAttachment} onRemove={onRemoveAttachment} onOpen={onOpenAttachment} />
            {skills}
          </View>
        ) : undefined}
        fieldProps={{
          editable: !disabled,
          keyboardAppearance: theme,
          selection,
          onSelectionChange: (event: TextInputSelectionChangeEvent) => onSelectionChange(event.nativeEvent.selection),
          onKeyPress: Platform.OS === 'web' ? (event) => {
            if (!webReturnSends(event)) return;
            event.preventDefault();
            submit();
          } : undefined,
        }}
        renderField={(field) => (
          <ComposerKeys onSubmit={submit} style={styles.fieldWrap}>
            {inputPasteAvailable ? (
              <TextInputWrapper
                style={styles.fieldWrap}
                onPaste={(payload: InputPasteEvent) => {
                  // Text is already in the input; only images need handling.
                  if (payload.type === 'images' && payload.uris.length && canAttach && !disabled) onPasteImages(payload.uris);
                }}
              >
                {field}
              </TextInputWrapper>
            ) : field}
          </ComposerKeys>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // The field's wrappers sit in the composer's wrapping row: without a width
  // they take the text's, and a placeholder longer than the pill runs under
  // the send button (the field's own `width: 100%` resolves against them).
  fieldWrap: { width: '100%' },
});
