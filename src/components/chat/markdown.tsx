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
        if (part.type === 'code') {
          return <NativeText key={key} className="rounded-md bg-background-tertiary-default px-1.5 py-0.5 font-mono text-[13px] text-text-primary">{` ${part.text} `}</NativeText>;
        }
        if (part.type === 'link' && part.href) {
          return <NativeText key={key} className="text-text-accent underline" accessibilityRole="link" onPress={() => openLink(part.href ?? '')}>{part.text}</NativeText>;
        }
        return <NativeText key={key}>{part.text}</NativeText>;
      })}
    </>
  );
}

function CodeBlock({ code, language }: { code: string; language?: string }) {
  const t = useT();
  return (
    <View className="my-1 overflow-hidden rounded-2xl border border-separator-border bg-background-secondary-default">
      <View className="flex-row items-center justify-between border-b border-separator-border bg-background-tertiary-default/50 px-3 py-1.5">
        <Text variant="caption-1" weight="medium" tone="secondary">{language || 'text'}</Text>
        <Button size="icon" variant="ghost" className="size-7 min-h-7 min-w-7 rounded-md" accessibilityLabel={t('common.copyCode')} onPress={() => { void Clipboard.setStringAsync(code); }}>
          <Icon name="copy-outline" size={14} className="text-foreground-icon-secondary" />
        </Button>
      </View>
      <ScrollView horizontal contentContainerClassName="p-3">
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
          <Text variant="body" tone="secondary">{block.type === 'ordered' ? `${block.ordinal}.` : '•'}</Text>
          <Text variant="body" className="flex-1" selectable><Inline text={block.text} /></Text>
        </View>
      );
    case 'quote':
      return (
        <View className="border-l-2 border-accent-500 pl-3">
          <Text variant="body" tone="secondary" selectable><Inline text={block.text} /></Text>
        </View>
      );
    case 'codeblock': return <CodeBlock code={block.code} language={block.language} />;
    case 'rule': return <Divider />;
    case 'table':
      return (
        <ScrollView horizontal>
          <View className="overflow-hidden rounded-xl border border-separator-border bg-background-primary-default">
            {[block.header, ...block.rows].map((row, rowIndex) => (
              <View key={rowIndex} className={rowIndex ? 'flex-row border-t border-separator-border' : 'flex-row bg-background-secondary-default'}>
                {row.map((cell, cellIndex) => (
                  <View key={cellIndex} className="w-36 px-3 py-2">
                    <Text variant="body-2" weight={rowIndex ? 'regular' : 'semibold'} selectable><Inline text={cell} /></Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    default:
      return <Text variant="body" selectable><Inline text={block.text} /></Text>;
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
