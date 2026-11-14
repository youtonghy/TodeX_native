import { parseMarkdownBlocks, parseMarkdownInline, type MarkdownBlock } from '@todex/protocol/markdown';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { memo, useMemo } from 'react';
import { ScrollView, Text as NativeText, View } from 'react-native';
import { useT } from '../../i18n';
import { CodeSnippet } from '../code/code-view';
import { fenceLanguage } from '../code/highlight';
import { Icon } from '../icon';
import { Button } from '../ui/button';
import { Divider } from '../ui/divider';
import { Heading } from '../ui/heading';
import { Text } from '../ui/text';

/** Only web links open (in the in-app browser); anything else stays text. */
const openLink = (href: string) => {
  if (/^https?:\/\//i.test(href)) void WebBrowser.openBrowserAsync(href);
};

function Inline({ text }: { text: string }) {
  return (
    <>
      {parseMarkdownInline(text).map((part, index) => {
        const key = `${index}-${part.type}`;
        if (part.type === 'bold') return <NativeText key={key} className="font-semibold">{part.text}</NativeText>;
        if (part.type === 'italic') return <NativeText key={key} className="italic">{part.text}</NativeText>;
        if (part.type === 'code') return <NativeText key={key} className="rounded bg-muted font-mono text-[13px]">{` ${part.text} `}</NativeText>;
        if (part.type === 'link' && part.href) {
          return <NativeText key={key} className="text-foreground underline" accessibilityRole="link" onPress={() => openLink(part.href ?? '')}>{part.text}</NativeText>;
        }
        return <NativeText key={key}>{part.text}</NativeText>;
      })}
    </>
  );
}

function CodeBlock({ code, language }: { code: string; language?: string }) {
  const t = useT();
  return (
    <View className="overflow-hidden rounded-lg border border-border bg-muted">
      <View className="flex-row items-center justify-between px-3 pt-1.5">
        <Text size="xs" className="text-muted-foreground">{language || ' '}</Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('common.copyCode')} onPress={() => { void Clipboard.setStringAsync(code); }}>
          <Icon name="copy-outline" size={14} className="text-muted-foreground" />
        </Button>
      </View>
      <ScrollView horizontal contentContainerClassName="px-3 pb-3">
        <CodeSnippet code={code} language={fenceLanguage(language)} />
      </ScrollView>
    </View>
  );
}

function Block({ block }: { block: MarkdownBlock }) {
  switch (block.type) {
    case 'h1': return <Heading size="lg" selectable><Inline text={block.text} /></Heading>;
    case 'h2': return <Heading size="md" selectable><Inline text={block.text} /></Heading>;
    case 'h3': return <Heading size="sm" selectable><Inline text={block.text} /></Heading>;
    case 'bullet':
    case 'ordered':
      return (
        <View className="flex-row gap-2 pl-1">
          <Text className="text-muted-foreground">{block.type === 'ordered' ? `${block.ordinal}.` : '•'}</Text>
          <Text className="flex-1" selectable><Inline text={block.text} /></Text>
        </View>
      );
    case 'quote':
      return (
        <View className="border-l-2 border-border pl-3">
          <Text className="text-muted-foreground" selectable><Inline text={block.text} /></Text>
        </View>
      );
    case 'codeblock': return <CodeBlock code={block.code} language={block.language} />;
    case 'rule': return <Divider />;
    case 'table':
      return (
        <ScrollView horizontal>
          <View className="rounded-lg border border-border">
            {[block.header, ...block.rows].map((row, rowIndex) => (
              <View key={rowIndex} className={rowIndex ? 'flex-row border-t border-border' : 'flex-row bg-muted'}>
                {row.map((cell, cellIndex) => (
                  <View key={cellIndex} className="w-36 px-2 py-1.5">
                    <Text size="sm" className={rowIndex ? undefined : 'font-semibold'} selectable><Inline text={cell} /></Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    default:
      return <Text selectable><Inline text={block.text} /></Text>;
  }
}

/** Assistant Markdown through the protocol's parser (the same blocks the desktop renders). */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => parseMarkdownBlocks(text), [text]);
  return (
    <View className="gap-2">
      {blocks.map((block, index) => <Block key={index} block={block} />)}
    </View>
  );
});
