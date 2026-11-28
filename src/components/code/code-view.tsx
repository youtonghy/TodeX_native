import { memo, useEffect, useMemo, useState } from 'react';
import { FlatList, ScrollView, Text, View } from 'react-native';
import { runLater } from '../later';
import { highlightLines, type CodeToken, type HighlightLanguage } from './highlight';
import { cachedCodeRuns, highlightCodeRuns, isSmallSnippet, scopeClass, type CodeRun } from './snippet';

const CODE_TEXT = 'font-mono text-[12px] leading-[18px] text-foreground';

/** One line of highlighted code (an empty line keeps its height). */
export function CodeLine({ tokens }: { tokens: readonly CodeToken[] }) {
  return (
    <Text selectable className={CODE_TEXT}>
      {tokens.length ? tokens.map((token, index) => (
        <Text key={index} className={scopeClass(token.scope)}>{token.text}</Text>
      )) : ' '}
    </Text>
  );
}

/**
 * A Markdown code block: one text of merged style runs, no virtualisation. A
 * large block shows its text uncoloured first and colours in a later task,
 * so opening a chat with long code is not held up by highlighting it; one
 * highlighted before (kept by `highlightCodeRuns`) colours at once.
 */
export const CodeSnippet = memo(function CodeSnippet({ code, language }: { code: string; language: HighlightLanguage }) {
  const source = code.replace(/\n$/, '');
  const immediate = useMemo(
    () => cachedCodeRuns(source, language)
      ?? (language === 'plaintext' || isSmallSnippet(source) ? highlightCodeRuns(source, language) : undefined),
    [source, language],
  );
  const [late, setLate] = useState<{ source: string; language: HighlightLanguage; runs: CodeRun[] } | null>(null);
  useEffect(() => {
    if (immediate) return undefined;
    return runLater(() => setLate({ source, language, runs: highlightCodeRuns(source, language) }));
  }, [immediate, source, language]);
  const runs = immediate ?? (late?.source === source && late.language === language ? late.runs : undefined);
  return (
    <Text className={CODE_TEXT}>
      {runs ? runs.map((run, index) => (run.className ? <Text key={index} className={run.className}>{run.text}</Text> : run.text)) : source}
    </Text>
  );
});

/**
 * A whole file: highlighted, with line numbers, one row per line in a
 * virtualised list, scrolling sideways for long lines.
 */
export const CodeView = memo(function CodeView({ code, language }: { code: string; language: HighlightLanguage }) {
  const lines = useMemo(() => highlightLines(code.replace(/\n$/, ''), language), [code, language]);
  const gutter = String(lines.length).length;
  return (
    <ScrollView horizontal className="flex-1" contentContainerClassName="min-w-full">
      <FlatList
        data={lines}
        keyExtractor={(_, index) => String(index)}
        contentContainerClassName="py-2 pr-4"
        initialNumToRender={60}
        maxToRenderPerBatch={80}
        windowSize={15}
        renderItem={({ item, index }) => (
          <View className="flex-row">
            <Text className="pl-2 pr-3 text-right font-mono text-[12px] leading-[18px] text-muted" style={{ minWidth: gutter * 8 + 20 }}>
              {index + 1}
            </Text>
            <CodeLine tokens={item} />
          </View>
        )}
      />
    </ScrollView>
  );
});
