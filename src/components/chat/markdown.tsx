import { parseMarkdownInline, type MarkdownBlock, type MarkdownInline } from '@todex/protocol/markdown';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { createContext, memo, useContext, useMemo, useState } from 'react';
import { Image, Linking, ScrollView, Text as NativeText, View, type ImageLoadEvent } from 'react-native';
import { useT } from '../../i18n';
import { endsInOpenFence, markdownBlocks, sameBlock } from '../../session/markdownBlocks';
import { workspaceLinkTarget, type WorkspaceLinkTarget } from '../../session/workspaceLink';
import { CodeSnippet } from '../code/code-view';
import { fenceLanguage } from '../code/highlight';
import { Icon, iconSource } from '../icon';
import { Button } from '@todex/beui/beui/components/button';
import { Divider, Heading, Text, type TextSize } from '../text';

export type MarkdownLinkHandler = {
  workspacePath?: string;
  previewSupported?: boolean;
  onOpenTarget?: (target: NonNullable<WorkspaceLinkTarget>) => void;
};

/** Optional link handler provided by `ChatView` so workspace/file/loopback links open inside the workbench. */
export const MarkdownLinkContext = createContext<MarkdownLinkHandler | null>(null);

const openLink = (href: string, handler: MarkdownLinkHandler | null) => {
  if (handler?.onOpenTarget) {
    const target = workspaceLinkTarget(href, handler.workspacePath, { previewSupported: handler.previewSupported });
    if (target) {
      handler.onOpenTarget(target);
      return;
    }
  }
  if (/^https?:\/\//i.test(href)) {
    void WebBrowser.openBrowserAsync(href);
  } else if (/^mailto:/i.test(href)) {
    void Linking.openURL(href).catch(() => undefined);
  }
};

function Inline({ text }: { text: string }) {
  const parts = useMemo(() => parseMarkdownInline(text), [text]);
  return <InlineParts parts={parts} />;
}

function InlineParts({ parts }: { parts: readonly MarkdownInline[] }) {
  const linkHandler = useContext(MarkdownLinkContext);
  return (
    <>
      {parts.map((part, index) => {
        const key = `${index}-${part.type}`;
        if (part.type === 'bold') return <NativeText key={key} className="font-semibold">{part.text}</NativeText>;
        if (part.type === 'italic') return <NativeText key={key} className="italic">{part.text}</NativeText>;
        if (part.type === 'strike') return <NativeText key={key} className="line-through">{part.text}</NativeText>;
        if (part.type === 'code') return <NativeText key={key} className="rounded bg-surface font-mono text-[13px]">{` ${part.text} `}</NativeText>;
        if (part.type === 'link' && part.href) {
          return <NativeText key={key} className="text-foreground underline" accessibilityRole="link" onPress={() => openLink(part.href ?? '', linkHandler)}>{part.text}</NativeText>;
        }
        // An image inside running text (a heading) shows its alt text; `RichText` draws images as blocks.
        // Plain text needs no text component of its own: it takes the enclosing one's style.
        return part.text;
      })}
    </>
  );
}

/** The host of an http(s) image URL, else '' (the desktop's `remoteImageHost`). */
function remoteImageHost(src: string): string {
  try {
    const url = new URL(src);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.host : '';
  } catch {
    return '';
  }
}

/**
 * The desktop's `MarkdownImage`: a remote image loads only after a tap that
 * names its host (an image URL can carry data out without one); anything else
 * (relative paths) shows its alt text. Loaded, it fits the width without
 * growing past its own size.
 */
function MarkdownImage({ src, alt }: { src: string; alt: string }) {
  const t = useT();
  const [load, setLoad] = useState(false);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const url = src.trim();
  const host = remoteImageHost(url);
  if (!host || failed) return alt ? <Text className="text-muted">{alt}</Text> : null;
  if (!load) {
    return (
      <View className="flex-row">
        <Button size="sm" variant="secondary" startIcon={iconSource('image')} numberOfLines={2} onPress={() => setLoad(true)}>
          {alt ? t('markdown.loadImageAlt', { host, alt }) : t('markdown.loadImage', { host })}
        </Button>
      </View>
    );
  }
  const onLoad = (event: ImageLoadEvent) => {
    const { width, height } = event.nativeEvent.source;
    if (width > 0 && height > 0) setSize({ width, height });
  };
  return (
    <Image
      source={{ uri: url }}
      accessible
      accessibilityLabel={alt || undefined}
      resizeMode="contain"
      onLoad={onLoad}
      onError={() => setFailed(true)}
      className="rounded-lg"
      style={size ? { width: size.width, maxWidth: '100%', aspectRatio: size.width / size.height } : { width: '100%', aspectRatio: 4 / 3 }}
    />
  );
}

type Segment = { image: MarkdownInline; parts?: undefined } | { image?: undefined; parts: MarkdownInline[] };

/** Runs of text between images, each image on its own. */
function segments(parts: readonly MarkdownInline[]): Segment[] {
  const result: Segment[] = [];
  for (const part of parts) {
    const last = result[result.length - 1];
    if (part.type === 'image') result.push({ image: part });
    else if (last?.parts) last.parts.push(part);
    else result.push({ parts: [part] });
  }
  return result;
}

/** A block's text: one text component, or a column of text runs and images when it holds any. */
function RichText({ text, size, className, containerClassName }: { text: string; size?: TextSize; className?: string; containerClassName?: string }) {
  const parts = useMemo(() => parseMarkdownInline(text), [text]);
  const runs = useMemo(() => (parts.some((part) => part.type === 'image') ? segments(parts) : null), [parts]);
  if (!runs) return <Text size={size} className={`${className ?? ''} ${containerClassName ?? ''}`}><InlineParts parts={parts} /></Text>;
  return (
    <View className={`gap-2 ${containerClassName ?? ''}`}>
      {runs.map((run, index) => (run.image
        ? <MarkdownImage key={index} src={run.image.href ?? ''} alt={run.image.text} />
        : <Text key={index} size={size} className={className}><InlineParts parts={run.parts} /></Text>))}
    </View>
  );
}

const BULLETS = ['•', '◦', '▪'];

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
    case 'h3': return <Heading size={block.level ? 'xs' : 'sm'}><Inline text={block.text} /></Heading>;
    case 'bullet':
    case 'ordered': {
      const depth = block.depth ?? 0;
      return (
        <View className="flex-row gap-2" style={{ paddingLeft: 4 + depth * 16 }}>
          {block.type === 'ordered' ? <Text className="text-muted">{`${block.ordinal}.`}</Text> : block.checked === undefined ? <Text className="text-muted">{BULLETS[depth % BULLETS.length]}</Text> : null}
          {block.checked === undefined ? null : (
            // Read-only, as the desktop's disabled task checkboxes.
            <View className="h-6 justify-center" accessible accessibilityRole="checkbox" accessibilityState={{ checked: block.checked, disabled: true }}>
              <Icon name={block.checked ? 'checkbox' : 'square-outline'} size={16} className="text-muted" />
            </View>
          )}
          <RichText text={block.text} containerClassName="flex-1" />
        </View>
      );
    }
    case 'quote':
      return (
        <View className="border-l-2 border-border pl-3">
          <RichText text={block.text} className="text-muted" />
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
                    <RichText text={cell} size="sm" className={rowIndex ? undefined : 'font-semibold'} />
                  </View>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    default:
      return <RichText text={block.text} />;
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
