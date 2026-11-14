import { memo, useMemo } from 'react';
import { FlatList, ScrollView, Text, View } from 'react-native';
import { highlightLines, type CodeToken, type HighlightLanguage } from './highlight';

/** Theme colours for highlight.js scopes (the first segment decides: `title.function` → `title`). */
const SCOPE_CLASSES: Record<string, string> = {
  keyword: 'text-syntax-keyword',
  'selector-tag': 'text-syntax-keyword',
  tag: 'text-syntax-keyword',
  doctag: 'text-syntax-keyword',
  'meta-keyword': 'text-syntax-keyword',
  string: 'text-success',
  regexp: 'text-success',
  addition: 'text-success',
  'template-tag': 'text-success',
  'template-variable': 'text-success',
  number: 'text-warning',
  literal: 'text-warning',
  symbol: 'text-warning',
  bullet: 'text-warning',
  link: 'text-warning',
  type: 'text-destructive',
  built_in: 'text-destructive',
  deletion: 'text-destructive',
  'selector-class': 'text-destructive',
  comment: 'text-muted-foreground italic',
  quote: 'text-muted-foreground italic',
  meta: 'text-muted-foreground',
  title: 'font-semibold',
  section: 'font-semibold',
  name: 'font-semibold',
  strong: 'font-semibold',
  emphasis: 'italic',
};

function scopeClass(scope: string | undefined): string | undefined {
  if (!scope) return undefined;
  return SCOPE_CLASSES[scope] ?? SCOPE_CLASSES[scope.split('.')[0]];
}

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

/** A short snippet (a Markdown code block): highlighted lines in one text, no virtualisation. */
export const CodeSnippet = memo(function CodeSnippet({ code, language }: { code: string; language: HighlightLanguage }) {
  const lines = useMemo(() => highlightLines(code.replace(/\n$/, ''), language), [code, language]);
  return (
    <Text selectable className={CODE_TEXT}>
      {lines.map((tokens, line) => (
        <Text key={line}>
          {line ? '\n' : ''}
          {tokens.map((token, index) => <Text key={index} className={scopeClass(token.scope)}>{token.text}</Text>)}
        </Text>
      ))}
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
            <Text className="pl-2 pr-3 text-right font-mono text-[12px] leading-[18px] text-muted-foreground" style={{ minWidth: gutter * 8 + 20 }}>
              {index + 1}
            </Text>
            <CodeLine tokens={item} />
          </View>
        )}
      />
    </ScrollView>
  );
});
