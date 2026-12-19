import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, ScrollView, Text, View } from 'react-native';
import { runLater } from '../later';
import { type CodeToken, type HighlightLanguage } from './highlight';
import { cachedCodeLineRuns, cachedCodeRuns, highlightCodeLineRuns, highlightCodeRuns, isSmallSnippet, scopeClass, type CodeRun } from './snippet';

const CODE_TEXT = 'font-mono text-[12px] leading-[18px] text-foreground';
const lineKeyExtractor = (_: unknown, index: number) => String(index);

/** One line of highlighted code (an empty line keeps its height). */
export function CodeLine({ tokens }: { tokens: readonly CodeToken[] }) {
  return (
    <Text selectable className={CODE_TEXT}>
      {tokens.length ? tokens.map((token, index) => {
        const className = scopeClass(token.scope);
        return className ? <Text key={index} className={className}>{token.text}</Text> : token.text;
      }) : ' '}
    </Text>
  );
}

const CodeLineRow = memo(function CodeLineRow({ item, index, gutterWidth }: {
  item: readonly CodeRun[] | string;
  index: number;
  gutterWidth: number;
}) {
  return (
    <View className="flex-row">
      <Text className="pl-2 pr-3 text-right font-mono text-[12px] leading-[18px] text-muted" style={{ minWidth: gutterWidth }}>
        {index + 1}
      </Text>
      <Text selectable className={CODE_TEXT}>
        {typeof item === 'string'
          ? (item || ' ')
          : item.length
            ? item.map((run, runIndex) => (run.className ? <Text key={runIndex} className={run.className}>{run.text}</Text> : run.text))
            : ' '}
      </Text>
    </View>
  );
});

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
 * A whole file: highlighted into per-line merged runs, with line numbers, one
 * row per line in a virtualised list, scrolling sideways for long lines. Large
 * files show plain text immediately and colour in a later task so opening a
 * file never blocks the JS thread; results stay in an LRU cache across reopens.
 */
export const CodeView = memo(function CodeView({ code, language }: { code: string; language: HighlightLanguage }) {
  const source = useMemo(() => code.replace(/\n$/, ''), [code]);
  const plainLines = useMemo(() => source.split('\n'), [source]);
  const immediate = useMemo(
    () => cachedCodeLineRuns(source, language)
      ?? (language === 'plaintext' || isSmallSnippet(source) ? highlightCodeLineRuns(source, language) : undefined),
    [source, language],
  );
  const [late, setLate] = useState<{ source: string; language: HighlightLanguage; runs: CodeRun[][] } | null>(null);
  useEffect(() => {
    if (immediate) return undefined;
    return runLater(() => setLate({ source, language, runs: highlightCodeLineRuns(source, language) }));
  }, [immediate, source, language]);
  const lines: readonly (readonly CodeRun[] | string)[] = immediate
    ?? (late?.source === source && late.language === language ? late.runs : plainLines);
  const gutterWidth = String(lines.length).length * 8 + 20;
  const renderItem = useCallback(
    ({ item, index }: { item: readonly CodeRun[] | string; index: number }) => (
      <CodeLineRow item={item} index={index} gutterWidth={gutterWidth} />
    ),
    [gutterWidth],
  );
  return (
    <ScrollView horizontal className="flex-1" contentContainerClassName="min-w-full">
      <FlatList
        data={lines}
        keyExtractor={lineKeyExtractor}
        contentContainerClassName="py-2 pr-4"
        initialNumToRender={40}
        maxToRenderPerBatch={40}
        windowSize={11}
        renderItem={renderItem}
      />
    </ScrollView>
  );
});
