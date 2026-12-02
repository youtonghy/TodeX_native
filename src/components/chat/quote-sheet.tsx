import { createContext, useContext, useState } from 'react';
import { TextInput, View, useWindowDimensions } from 'react-native';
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
      {open ? <QuoteSheet text={text} onClose={() => setOpen(false)} onQuote={(selected) => actions.addQuote(selected, messageId)} /> : null}
    </>
  );
}

function QuoteSheet({ text, onClose, onQuote }: { text: string; onClose: () => void; onQuote: (selected: string) => boolean }) {
  const t = useT();
  const { height } = useWindowDimensions();
  const [isOpen, setIsOpen] = useState(true);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const selected = text.slice(Math.min(selection.start, selection.end), Math.max(selection.start, selection.end));
  return (
    <BottomSheet
      isOpen={isOpen}
      onOpenChange={(open) => { if (!open) onClose(); }}
      // The field scrolls and selects; the handle drags the sheet.
      enableContentPanningGesture={false}
    >
      <BottomSheetTitle>{t('chat.quoteReply')}</BottomSheetTitle>
      <Text size="sm" className="text-muted">{t('chat.quoteHint')}</Text>
      {/* Editable only so it can take a selection: no keyboard opens, and edits are not kept. */}
      <StyledTextInput
        value={text}
        onChangeText={() => undefined}
        onSelectionChange={(event) => setSelection(event.nativeEvent.selection)}
        multiline
        scrollEnabled
        showSoftInputOnFocus={false}
        caretHidden
        autoCorrect={false}
        spellCheck={false}
        textAlignVertical="top"
        accessibilityLabel={t('chat.quoteHint')}
        style={{ maxHeight: height * 0.5 }}
        className="rounded-2xl bg-surface px-3.5 py-2.5 text-base text-foreground"
      />
      <View className="flex-row justify-end gap-2 pt-2">
        <Button size="sm" variant="secondary" onPress={() => setIsOpen(false)}>{t('common.cancel')}</Button>
        <Button
          size="sm"
          disabled={!selected.trim()}
          onPress={() => {
            if (onQuote(selected)) setIsOpen(false);
          }}
        >{t('chat.quoteAdd')}</Button>
      </View>
    </BottomSheet>
  );
}
