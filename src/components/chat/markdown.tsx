import { parseMarkdownBlocks, parseMarkdownInline, type MarkdownBlock } from '@todex/protocol/markdown';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { Button, Separator, Typography } from 'heroui-native';
import { memo, useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useT } from '../../i18n';
import { CodeSnippet } from '../code/code-view';
import { fenceLanguage } from '../code/highlight';
import { Icon } from '../icon';

/** Only web links open (in the in-app browser); anything else stays text. */
const openLink = (href: string) => {
  if (/^https?:\/\//i.test(href)) void WebBrowser.openBrowserAsync(href);
};

function Inline({ text }: { text: string }) {
  return (
    <>
      {parseMarkdownInline(text).map((part, index) => {
        const key = `${index}-${part.type}`;
        if (part.type === 'bold') return <Text key={key} className="font-semibold">{part.text}</Text>;
        if (part.type === 'italic') return <Text key={key} className="italic">{part.text}</Text>;
        if (part.type === 'code') return <Text key={key} className="rounded bg-surface-secondary font-mono text-[13px]">{` ${part.text} `}</Text>;
        if (part.type === 'link' && part.href) {
          return <Text key={key} className="text-accent underline" accessibilityRole="link" onPress={() => openLink(part.href ?? '')}>{part.text}</Text>;
        }
        return <Text key={key}>{part.text}</Text>;
      })}
    </>
  );
}

function CodeBlock({ code, language }: { code: string; language?: string }) {
  const t = useT();
  return (
    <View className="overflow-hidden rounded-lg bg-surface-secondary">
      <View className="flex-row items-center justify-between px-3 pt-1.5">
        <Typography.Paragraph type="body-xs" color="muted">{language || ' '}</Typography.Paragraph>
        <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('common.copyCode')} onPress={() => { void Clipboard.setStringAsync(code); }}>
          <Icon name="copy-outline" size={14} className="text-muted" />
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
    case 'h1': return <Typography.Heading type="h4" selectable><Inline text={block.text} /></Typography.Heading>;
    case 'h2': return <Typography.Heading type="h5" selectable><Inline text={block.text} /></Typography.Heading>;
    case 'h3': return <Typography.Heading type="h6" selectable><Inline text={block.text} /></Typography.Heading>;
    case 'bullet':
    case 'ordered':
      return (
        <View className="flex-row gap-2 pl-1">
          <Typography.Paragraph color="muted">{block.type === 'ordered' ? `${block.ordinal}.` : '•'}</Typography.Paragraph>
          <Typography.Paragraph className="flex-1" selectable><Inline text={block.text} /></Typography.Paragraph>
        </View>
      );
    case 'quote':
      return (
        <View className="border-l-2 border-border pl-3">
          <Typography.Paragraph color="muted" selectable><Inline text={block.text} /></Typography.Paragraph>
        </View>
      );
    case 'codeblock': return <CodeBlock code={block.code} language={block.language} />;
    case 'rule': return <Separator />;
    case 'table':
      return (
        <ScrollView horizontal>
          <View className="rounded-lg border border-border">
            {[block.header, ...block.rows].map((row, rowIndex) => (
              <View key={rowIndex} className={rowIndex ? 'flex-row border-t border-border' : 'flex-row bg-surface-secondary'}>
                {row.map((cell, cellIndex) => (
                  <View key={cellIndex} className="w-36 px-2 py-1.5">
                    <Typography.Paragraph type="body-sm" weight={rowIndex ? 'normal' : 'semibold'} selectable><Inline text={cell} /></Typography.Paragraph>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    default:
      return <Typography.Paragraph selectable><Inline text={block.text} /></Typography.Paragraph>;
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
