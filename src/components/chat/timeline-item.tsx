import type { TimelineEntry } from '@todex/protocol/mobileParity';
import * as Clipboard from 'expo-clipboard';
import { Button, Spinner, Typography } from 'heroui-native';
import { memo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { Icon } from '../icon';
import { Markdown } from './markdown';

export type ChatItem =
  | { type: 'entry'; id: string; entry: TimelineEntry; lastOfTurn: boolean }
  | { type: 'executionGroup'; id: string; entries: TimelineEntry[]; active: boolean }
  | { type: 'loadEarlier'; id: string }
  | { type: 'replying'; id: string };

function Bubble({ entry }: { entry: TimelineEntry }) {
  return (
    <View className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-accent px-4 py-2.5">
      <Typography.Paragraph className="text-accent-foreground" selectable>{entry.subtitle || entry.title}</Typography.Paragraph>
    </View>
  );
}

function Reply({ entry, lastOfTurn }: { entry: TimelineEntry; lastOfTurn: boolean }) {
  const t = useT();
  const text = entry.subtitle || entry.title;
  return (
    <View className="gap-1">
      <Markdown text={text} />
      {lastOfTurn ? (
        <Button size="sm" variant="ghost" isIconOnly className="self-start" accessibilityLabel={t('chat.copyReply')} onPress={() => { void Clipboard.setStringAsync(text); }}>
          <Icon name="copy-outline" size={15} className="text-muted" />
        </Button>
      ) : null}
    </View>
  );
}

function SystemLine({ entry }: { entry: TimelineEntry }) {
  const t = useT();
  if (entry.detailLocked) {
    return (
      <View className="flex-row items-center gap-2">
        <Icon name="lock-closed-outline" size={14} className="text-muted" />
        <Typography.Paragraph type="body-sm" color="muted" className="flex-1">{t('chat.lockedRow')}</Typography.Paragraph>
      </View>
    );
  }
  const error = entry.category === 'error';
  return (
    <View className={error ? 'rounded-lg bg-danger/10 px-3 py-2' : 'px-1'}>
      <Typography.Paragraph type="body-sm" color={error ? 'default' : 'muted'} className={error ? 'text-danger' : undefined} selectable>
        {[entry.title, entry.subtitle].filter(Boolean).join(' · ')}
      </Typography.Paragraph>
    </View>
  );
}

/** Folded steps of a turn: thinking, tool calls, approvals. */
function ExecutionGroup({ entries, active }: { entries: TimelineEntry[]; active: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const latest = entries[entries.length - 1];
  return (
    <View className="rounded-xl border border-border px-3 py-2">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((value) => !value)} className="flex-row items-center gap-2">
        {active ? <Spinner size="sm" /> : <Icon name="construct-outline" size={14} className="text-muted" />}
        <Typography.Paragraph type="body-sm" weight="medium" className="flex-1" numberOfLines={1}>
          {active && latest?.category === 'reasoning' ? t('chat.thinking') : t('chat.workProcess')}
        </Typography.Paragraph>
        <Typography.Paragraph type="body-xs" color="muted">{t('chat.steps', { count: entries.length })}</Typography.Paragraph>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-muted" />
      </Pressable>
      {open ? (
        <View className="mt-2 gap-2">
          {entries.map((entry) => (
            <View key={entry.id} className="gap-0.5">
              <Typography.Paragraph type="body-xs" weight="medium">{entry.category === 'reasoning' ? t('chat.thinking') : entry.title}</Typography.Paragraph>
              {entry.subtitle ? <Typography.Paragraph type="body-xs" color="muted" numberOfLines={6} selectable>{entry.subtitle}</Typography.Paragraph> : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export const TimelineItem = memo(function TimelineItem({ item, onLoadEarlier, loadingEarlier }: {
  item: ChatItem;
  onLoadEarlier: () => void;
  loadingEarlier: boolean;
}) {
  const t = useT();
  if (item.type === 'loadEarlier') {
    return (
      <Button size="sm" variant="ghost" className="self-center" isDisabled={loadingEarlier} onPress={onLoadEarlier}>
        {loadingEarlier ? <Spinner size="sm" /> : t('chat.loadEarlier')}
      </Button>
    );
  }
  if (item.type === 'replying') {
    return (
      <View className="flex-row items-center gap-2">
        <Spinner size="sm" />
        <Typography.Paragraph type="body-sm" color="muted">{t('chat.replying')}</Typography.Paragraph>
      </View>
    );
  }
  if (item.type === 'executionGroup') return <ExecutionGroup entries={item.entries} active={item.active} />;
  const { entry } = item;
  if (entry.kind === 'outgoing') return <Bubble entry={entry} />;
  if (entry.kind === 'incoming' && !entry.detailLocked) return <Reply entry={entry} lastOfTurn={item.lastOfTurn} />;
  return <SystemLine entry={entry} />;
});
