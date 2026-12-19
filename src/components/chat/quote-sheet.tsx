import * as Clipboard from 'expo-clipboard';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Keyboard, Platform, Pressable, TextInput, View, useWindowDimensions } from 'react-native';
import { withUniwind } from 'uniwind';
import { Button } from '@todex/beui/beui/components/button';
import { useT } from '../../i18n';
import { BottomSheet, BottomSheetTitle } from '../bottom-sheet';
import { iconSource } from '../icon';
import { Text } from '../text';

const StyledTextInput = withUniwind(TextInput);

/**
 * Where a quote goes and where "Jump to message" scrolls: the chat provides
 * both for its rows and its composer. A quote returns whether the composer
 * took it. Absent (a read-only conversation), replies offer no quote.
 */
export type ChatQuoteActions = {
  addQuote: (text: string, messageId: string) => boolean;
  addSideQuote?: (text: string, messageId: string) => boolean;
  jumpTo: (messageId: string) => void;
};

export const ChatQuoteContext = createContext<ChatQuoteActions | null>(null);

/**
 * The reply's quote action. The desktop quotes a text selection from its
 * floating "Add to conversation" button; React Native has no custom
 * selection menu on both platforms, so the reply opens in a sheet whose
 * field selects without a keyboard, and the button there quotes the
 * selection (`chat.quoteAdd`, a `chat.quoteName` reference).
 */
export function QuoteButton({ text, messageId }: { text: string; messageId: string }) {
  const t = useT();
  const actions = useContext(ChatQuoteContext);
  const [open, setOpen] = useState(false);
  if (!actions || !text.trim()) return null;
  return (
    <>
      <Button size="icon" variant="ghost" accessibilityLabel={t('chat.quoteReply')} onPress={() => setOpen(true)} icon={iconSource('quote-outline')} />
      {open ? <SelectionSheet text={text} messageId={messageId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/**
 * A message's content: a long press opens its text in the selection sheet.
 * Text in the list itself is not `selectable`, which on iOS only copies a
 * whole paragraph and on Android stops at each block's end and would take the
 * long press. The browser selects across blocks by itself.
 */
export function SelectableMessage({ text, messageId, className, children }: { text: string; messageId: string; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (Platform.OS === 'web' || !text.trim()) return <View className={className}>{children}</View>;
  return (
    <>
      {/* Not one accessibility element: a screen reader keeps reading the blocks, links and buttons inside. */}
      <Pressable accessible={false} onLongPress={() => setOpen(true)} className={className}>{children}</Pressable>
      {open ? <SelectionSheet text={text} messageId={messageId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Selects in a message's text, to copy it or (unless the conversation is read-only) quote it; the whole text while nothing is selected. */
function SelectionSheet({ text: latest, messageId, onClose }: { text: string; messageId: string; onClose: () => void }) {
  const t = useT();
  const actions = useContext(ChatQuoteContext);
  const { height } = useWindowDimensions();
  const [isOpen, setIsOpen] = useState(true);
  // As it was when opened: a reply still being written would move the selection.
  const [text] = useState(latest);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const selected = text.slice(Math.min(selection.start, selection.end), Math.max(selection.start, selection.end));
  const chosen = selected.trim() ? selected : text;
  // The composer's keyboard would cover the sheet's buttons.
  useEffect(() => { Keyboard.dismiss(); }, []);
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={(open) => { if (!open) onClose(); }}
      // The field scrolls and selects; the handle drags the sheet.
      enableContentPanningGesture={false}
    >
      <BottomSheetTitle>{t('chat.selectText')}</BottomSheetTitle>
      <Text size="sm" className="text-muted">{t(actions ? 'chat.quoteHint' : 'chat.selectHint')}</Text>
      {/* iOS selects in a read-only field, whose menu has no Cut or Paste. Android's must be editable to
          take a selection: no keyboard opens, and edits are not kept. */}
      <StyledTextInput
        value={text}
        editable={Platform.OS !== 'ios'}
        onChangeText={() => undefined}
        onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
        multiline
        scrollEnabled
        showSoftInputOnFocus={false}
        caretHidden
        autoCorrect={false}
        spellCheck={false}
        textAlignVertical="top"
        accessibilityLabel={t('chat.selectText')}
        style={{ maxHeight: height * 0.5 }}
        className="rounded-2xl bg-surface px-3.5 py-2.5 text-base text-foreground"
      />
      <View className="flex-row flex-wrap justify-end gap-2 pt-2">
        <Button
          size="sm"
          variant="secondary"
          onPress={() => {
            void Clipboard.setStringAsync(chosen);
            setIsOpen(false);
          }}
        >{t('common.copy')}</Button>
        {actions?.addSideQuote ? (
          <Button
            size="sm"
            variant="secondary"
            onPress={() => {
              if (actions.addSideQuote?.(chosen, messageId)) setIsOpen(false);
            }}
          >{t('chat.quoteAddSide')}</Button>
        ) : null}
        {actions ? (
          <Button
            size="sm"
            onPress={() => {
              if (actions.addQuote(chosen, messageId)) setIsOpen(false);
            }}
          >{t('chat.quoteAdd')}</Button>
        ) : null}
      </View>
    </BottomSheet>
  );
}
