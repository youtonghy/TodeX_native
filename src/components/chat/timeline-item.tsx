import type { TimelineEntry } from '@todex/protocol/mobileParity';
import * as Clipboard from 'expo-clipboard';
import { memo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { Icon } from '../icon';
import { Button, ButtonSpinner, ButtonText } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { Markdown } from './markdown';

export type ChatItem =
  | { type: 'entry'; id: string; entry: TimelineEntry; lastOfTurn: boolean }
  | { type: 'executionGroup'; id: string; entries: TimelineEntry[]; active: boolean; awaitingApproval: boolean }
  | { type: 'loadEarlier'; id: string }
  | { type: 'replying'; id: string };

function Bubble({ entry }: { entry: TimelineEntry }) {
  return (
    <View className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-background-secondary-default px-4 py-2.5">
      <Text variant="body" className="text-text-primary" selectable>{entry.subtitle || entry.title}</Text>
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
        <Button size="icon" variant="ghost" className="self-start" accessibilityLabel={t('chat.copyReply')} onPress={() => { void Clipboard.setStringAsync(text); }}>
          <Icon name="copy-outline" size={15} className="text-text-tertiary" />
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
        <Icon name="lock-closed-outline" size={14} className="text-text-tertiary" />
        <Text variant="body-2" tone="secondary" className="flex-1">{t('chat.lockedRow')}</Text>
      </View>
    );
  }
  const error = entry.category === 'error';
  return (
    <View className={error ? 'rounded-2lg bg-destructive/10 px-3 py-2' : 'px-1'}>
      <Text variant="body-2" className={error ? 'text-text-error-primary' : 'text-text-secondary'} selectable>
        {[entry.title, entry.subtitle].filter(Boolean).join(' · ')}
      </Text>
    </View>
  );
}

/** Folded steps of a turn: thinking, tool calls, approvals. */
/** The timeline titles approval rows in Chinese (`mobileParity`); rows tied to a request get the localized name. */
const stepTitle = (entry: TimelineEntry, t: ReturnType<typeof useT>) => (
  entry.category === 'reasoning' ? t('chat.thinking') : entry.requestId !== undefined ? t('chat.permissionApproval') : entry.title
);

function ExecutionGroup({ entries, active, awaitingApproval }: { entries: TimelineEntry[]; active: boolean; awaitingApproval: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const latest = entries[entries.length - 1];
  return (
    <View className="gap-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((value) => !value)}
        className="flex-row items-center gap-2 self-start rounded-xl px-2 py-1.5 active:bg-background-secondary-hover web:hover:bg-background-secondary-hover"
      >
        {awaitingApproval ? <Icon name="hand-left-outline" size={15} className="text-warning" />
          : active ? <Spinner size="small" /> : <Icon name="construct-outline" size={15} className="text-foreground-icon-secondary" />}
        <Text variant="body-2" weight="medium" className={awaitingApproval ? 'text-warning' : 'text-text-secondary'} numberOfLines={1}>
          {awaitingApproval ? t('chat.pendingApproval') : active && latest?.category === 'reasoning' ? t('chat.thinking') : t('chat.workProcess')}
        </Text>
        <View className="rounded-md bg-background-tertiary-default px-1.5 py-0.5">
          <Text variant="caption-1" weight="medium" tone="secondary" className="tabular-nums">{t('chat.steps', { count: entries.length })}</Text>
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} className="text-foreground-icon-tertiary" />
      </Pressable>
      {open ? (
        <View className="ml-3.5 gap-2 border-l border-separator-border pb-1 pl-3">
          {entries.map((entry) => (
            <View key={entry.id} className="gap-0.5">
              <Text variant="caption-1" weight="medium" className="text-text-primary">{stepTitle(entry, t)}</Text>
              {entry.subtitle ? <Text variant="caption-1" tone="secondary" numberOfLines={6} selectable>{entry.subtitle}</Text> : null}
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
        {loadingEarlier ? <ButtonSpinner /> : <ButtonText>{t('chat.loadEarlier')}</ButtonText>}
      </Button>
    );
  }
  if (item.type === 'replying') {
    return (
      <View className="flex-row items-center gap-2">
        <Spinner size="small" />
        <Text variant="body-2" tone="secondary">{t('chat.replying')}</Text>
      </View>
    );
  }
  if (item.type === 'executionGroup') return <ExecutionGroup entries={item.entries} active={item.active} awaitingApproval={item.awaitingApproval} />;
  const { entry } = item;
  if (entry.kind === 'outgoing') return <Bubble entry={entry} />;
  if (entry.kind === 'incoming' && !entry.detailLocked) return <Reply entry={entry} lastOfTurn={item.lastOfTurn} />;
  return <SystemLine entry={entry} />;
});
