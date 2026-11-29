import { parseMarkdownInline, type MarkdownBlock } from '@todex/protocol/markdown';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { memo, useMemo } from 'react';
import { ScrollView, Text as NativeText, View } from 'react-native';
import { useT } from '../../i18n';
import { endsInOpenFence, markdownBlocks, sameBlock } from '../../session/markdownBlocks';
import { CodeSnippet } from '../code/code-view';
import { fenceLanguage } from '../code/highlight';
import { iconSource } from '../icon';
import { Button } from '@todex/beui/beui/components/button';
import { Divider, Heading, Text } from '../text';

/** Only web links open (in the in-app browser); anything else stays text. */
const openLink = (href: string) => {
  if (/^https?:\/\//i.test(href)) void WebBrowser.openBrowserAsync(href);
};

function Inline({ text }: { text: string }) {
  const parts = useMemo(() => parseMarkdownInline(text), [text]);
  return (
    <>
      {parts.map((part, index) => {
        const key = `${index}-${part.type}`;
        if (part.type === 'bold') return <NativeText key={key} className="font-semibold">{part.text}</NativeText>;
        if (part.type === 'italic') return <NativeText key={key} className="italic">{part.text}</NativeText>;
        if (part.type === 'code') return <NativeText key={key} className="rounded bg-surface font-mono text-[13px]">{` ${part.text} `}</NativeText>;
        if (part.type === 'link' && part.href) {
          return <NativeText key={key} className="text-foreground underline" accessibilityRole="link" onPress={() => openLink(part.href ?? '')}>{part.text}</NativeText>;
        }
        // Plain text needs no text component of its own: it takes the enclosing one's style.
        return part.text;
      })}
    </>
  );
}

/** `open`: the reply is still streaming this block (its fence is not closed), shown uncoloured until it is. */
function CodeBlock({ code, language, open }: { code: string; language?: string; open: boolean }) {
  const t = useT();
  return (
    <View className="overflow-hidden rounded-lg border border-border bg-surface">
      <View className="flex-row items-center justify-between px-3 pt-1.5">
        <Text size="xs" className="text-muted">{language || ' '}</Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('common.copyCode')} onPress={() => { void Clipboard.setStringAsync(code); }} icon={iconSource('copy-outline')} />
      </View>
      <ScrollView horizontal contentContainerClassName="px-3 pb-3">
        <CodeSnippet code={code} language={open ? 'plaintext' : fenceLanguage(language)} />
      </ScrollView>
    </View>
  );
}

const Block = memo(function Block({ block, open }: { block: MarkdownBlock; open: boolean }) {
  switch (block.type) {
    case 'h1': return <Heading size="lg"><Inline text={block.text} /></Heading>;
    case 'h2': return <Heading size="md"><Inline text={block.text} /></Heading>;
    case 'h3': return <Heading size="sm"><Inline text={block.text} /></Heading>;
    case 'bullet':
    case 'ordered':
      return (
        <View className="flex-row gap-2 pl-1">
          <Text className="text-muted">{block.type === 'ordered' ? `${block.ordinal}.` : '•'}</Text>
          <Text className="flex-1"><Inline text={block.text} /></Text>
        </View>
      );
    case 'quote':
      return (
        <View className="border-l-2 border-border pl-3">
          <Text className="text-muted"><Inline text={block.text} /></Text>
        </View>
      );
    case 'codeblock': return <CodeBlock code={block.code} language={block.language} open={open} />;
    case 'rule': return <Divider />;
    case 'table':
      return (
        <ScrollView horizontal>
          <View className="rounded-lg border border-border">
            {[block.header, ...block.rows].map((row, rowIndex) => (
              <View key={rowIndex} className={rowIndex ? 'flex-row border-t border-border' : 'flex-row bg-surface'}>
                {row.map((cell, cellIndex) => (
                  <View key={cellIndex} className="w-36 px-2 py-1.5">
                    <Text size="sm" className={rowIndex ? undefined : 'font-semibold'}><Inline text={cell} /></Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    default:
      return <Text><Inline text={block.text} /></Text>;
  }
}, (previous, next) => previous.open === next.open && sameBlock(previous.block, next.block));

/** Assistant Markdown through the protocol's parser (the same blocks the desktop renders). */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => markdownBlocks(text), [text]);
  // While a reply streams only its last block changes; the memoized blocks
  // before it keep their render, and a code block still being written is not
  // highlighted again for every delta.
  return <MarkdownBlocks blocks={blocks} open={endsInOpenFence(text, blocks)} />;
});

/** Parsed blocks (all of a text's, or one row's run of a long reply); `open`: the last one is a code fence still being written. */
export const MarkdownBlocks = memo(function MarkdownBlocks({ blocks, open }: { blocks: readonly MarkdownBlock[]; open: boolean }) {
  return (
    <View className="gap-2">
      {blocks.map((block, index) => <Block key={index} block={block} open={open && index === blocks.length - 1} />)}
    </View>
  );
});
