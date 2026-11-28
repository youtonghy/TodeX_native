import { parseMarkdownBlocks, parseMarkdownInline, type MarkdownBlock } from '@todex/protocol/markdown';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { memo, useMemo } from 'react';
import { ScrollView, Text as NativeText, View } from 'react-native';
import { perfTime } from '../../dev/jsBlockProbe';
import { useT } from '../../i18n';
import { CodeSnippet } from '../code/code-view';
import { fenceLanguage } from '../code/highlight';
import { iconSource } from '../icon';
import { Button } from '../beui/beui/components/button';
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

/** Blocks are parsed afresh for every text: the same content renders the same. */
function sameBlock(a: MarkdownBlock, b: MarkdownBlock): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'codeblock': return b.type === 'codeblock' && a.code === b.code && a.language === b.language;
    case 'ordered': return b.type === 'ordered' && a.text === b.text && a.ordinal === b.ordinal;
    case 'rule': return true;
    case 'table': return b.type === 'table' && sameCells([a.header, ...a.rows], [b.header, ...b.rows]);
    default: return 'text' in b && a.text === b.text;
  }
}

function sameCells(a: readonly (readonly string[])[], b: readonly (readonly string[])[]): boolean {
  return a.length === b.length && a.every((row, index) => row.length === b[index].length && row.every((cell, column) => cell === b[index][column]));
}

// Long replies keep their blocks across mounts: one scrolled out of the chat's
// window and back, or opened again, is not parsed again. Short ones parse in
// no time and are not kept.
const KEEP_BLOCKS_FROM = 4_000;
const KEPT_BLOCKS = 32;
const keptBlocks = new Map<string, MarkdownBlock[]>();

function markdownBlocks(text: string): MarkdownBlock[] {
  if (text.length < KEEP_BLOCKS_FROM) return parseMarkdownBlocks(text);
  const kept = keptBlocks.get(text);
  if (kept) {
    keptBlocks.delete(text);
    keptBlocks.set(text, kept);
    return kept;
  }
  const blocks = perfTime(`markdown parse ${text.length} chars`, () => parseMarkdownBlocks(text));
  keptBlocks.set(text, blocks);
  if (keptBlocks.size > KEPT_BLOCKS) {
    const [oldest] = keptBlocks.keys();
    keptBlocks.delete(oldest);
  }
  return blocks;
}

/** The text ends inside a code fence: a streaming reply has not closed it yet. */
function endsInOpenFence(text: string, blocks: readonly MarkdownBlock[]): boolean {
  return blocks[blocks.length - 1]?.type === 'codeblock' && !/(?:^|\n)[ \t]*(?:`{3,}|~{3,})[ \t]*$/.test(text.trimEnd());
}

/** Assistant Markdown through the protocol's parser (the same blocks the desktop renders). */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const blocks = useMemo(() => markdownBlocks(text), [text]);
  // While a reply streams only its last block changes; the memoized blocks
  // before it keep their render, and a code block still being written is not
  // highlighted again for every delta.
  const open = endsInOpenFence(text, blocks);
  return (
    <View className="gap-2">
      {blocks.map((block, index) => <Block key={index} block={block} open={open && index === blocks.length - 1} />)}
    </View>
  );
});
