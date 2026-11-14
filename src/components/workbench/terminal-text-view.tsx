import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, Text as NativeText, View } from 'react-native';
import { useT } from '../../i18n';
import { Input, InputField } from '../ui/input';
import { Text } from '../ui/text';
import { appendPlainTerminal } from './format';
import type { TerminalViewProps } from './terminal-bridge';

/**
 * The terminal as plain text, for a build without the xterm WebView: the
 * output without colours or cursor movement, and a line to type commands
 * into (sent with Return). Full-screen programs (vim, top) need the WebView.
 */
export function TerminalTextView({ stream, onInput }: TerminalViewProps) {
  const t = useT();
  const [output, setOutput] = useState(() => appendPlainTerminal('', stream.snapshot()));
  const [line, setLine] = useState('');
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  // A pane shows one terminal's stream for its whole life; the kept output seeds the state above.
  useEffect(() => {
    return stream.subscribe((update) => {
      setOutput((current) => appendPlainTerminal(update.kind === 'reset' ? '' : current, update.data));
    });
  }, [stream]);

  return (
    <View className="flex-1">
      <Text variant="caption-1" className="px-3 pt-2 text-text-secondary">{t('workbench.terminalTextMode')}</Text>
      <ScrollView
        ref={scroll}
        className="flex-1"
        contentContainerClassName="px-3 py-2"
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
      >
        <NativeText selectable className="font-mono text-[12px] leading-[17px] text-text-primary">{output}</NativeText>
      </ScrollView>
      <View className="border-t border-separator-border px-2 py-1.5">
        <Input>
          <InputField
            value={line}
            onChangeText={setLine}
            placeholder={t('workbench.terminalCommand')}
            accessibilityLabel={t('workbench.terminalCommand')}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="send"
            submitBehavior="submit"
            onSubmitEditing={() => {
              onInput(`${line}\r`);
              setLine('');
            }}
            className="font-mono"
          />
        </Input>
      </View>
    </View>
  );
}
