import { providerDisplayName } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ProviderIcon } from '../components/conversations/sidebar-icons';
import { PlanLimits, usePlanLimits } from '../components/home/plan-limits';
import { Icon } from '../components/icon';
import { useOpenDetail } from '../components/layout/use-open-detail';
import { useWideLayout } from '../components/layout/use-wide-layout';
import { Tag } from '../components/tag';
import { Button, ButtonText } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Text } from '../components/ui/text';
import { useThemeColors } from '../components/use-theme-colors';
import { useT, type MessageKey } from '../i18n';
import { conversationList, usageLog } from '../session';
import { isPaired } from '../session/backends';
import type { ConversationItem } from '../session/conversations';
import { HOME_COLUMNS, homeLayout, type HomeWidgetId } from '../session/homeLayout';
import { homeSummary, type WaitingReason } from '../session/homeSummary';
import { useStore } from '../session/store';
import { useBackends } from '../session/useBackends';
import { useSeen } from '../session/useConversations';

const MINUTE = 60_000;

const WAITING_KEYS: Record<WaitingReason, MessageKey> = {
  permission: 'home.waitPermission',
  issue: 'sidebar.statusIssue',
  unread: 'sidebar.statusUnread',
};

/** `1.2k`, `3.4M`: token counts as the desktop's home tiles show them. */
function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

function Stat({ value }: { value: string }) {
  return <Text className="text-3xl font-semibold tabular-nums text-text-primary">{value}</Text>;
}

/** One conversation of a list card: its agent, title, where it runs, and a trailing status. */
function ConversationLine({ item, subtitle, trailing, onOpen }: { item: ConversationItem; subtitle: string; trailing?: ReactNode; onOpen: () => void }) {
  const t = useT();
  const [iconColor] = useThemeColors(['text-secondary']);
  const title = item.title === null ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation');
  return (
    <Pressable accessibilityRole="button" onPress={onOpen} className="min-h-11 flex-row items-center gap-2.5 rounded-lg px-1 py-1.5 active:bg-background-primary-hover">
      <ProviderIcon provider={item.provider} color={iconColor} size={18} />
      <View className="min-w-0 flex-1">
        <Text variant="body-2" weight="medium" numberOfLines={1} className="text-text-primary">{title}</Text>
        {subtitle ? <Text variant="caption-1" tone="secondary" numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {trailing}
    </Pressable>
  );
}

/** A card's frame; while customizing it carries move, width and remove controls. */
function WidgetFrame({ title, editing, canUp, canDown, span, onUp, onDown, onWidth, onRemove, children }: {
  title: string;
  editing: boolean;
  canUp: boolean;
  canDown: boolean;
  span: number;
  onUp: () => void;
  onDown: () => void;
  onWidth: () => void;
  onRemove: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Card size="sm" className={`gap-2 rounded-xl border-separator-border bg-background-primary-default shadow-card ${editing ? 'border-dashed border-accent-500/60' : ''}`}>
      <View className="flex-row items-center gap-1">
        <Text variant="body-2" weight="medium" tone="secondary" numberOfLines={1} className="flex-1">{title}</Text>
        {editing ? (
          <>
            <Button size="icon" variant="ghost" isDisabled={!canUp} accessibilityLabel={t('home.move', { name: title })} onPress={onUp}>
              <Icon name="arrow-up" size={15} className="text-text-primary" />
            </Button>
            <Button size="icon" variant="ghost" isDisabled={!canDown} accessibilityLabel={t('home.move', { name: title })} onPress={onDown}>
              <Icon name="arrow-down" size={15} className="text-text-primary" />
            </Button>
            <Button size="icon" variant="ghost" accessibilityLabel={t('home.resize', { name: title })} onPress={onWidth}>
              <Text variant="caption-1" weight="semibold">{`${span}/${HOME_COLUMNS}`}</Text>
            </Button>
            <Button size="icon" variant="ghost" accessibilityLabel={t('home.remove', { name: title })} onPress={onRemove}>
              <Icon name="close" size={16} className="text-destructive" />
            </Button>
          </>
        ) : null}
      </View>
      {children}
    </Card>
  );
}

/**
 * The home page (the desktop's `HomePanel`): counts of running and waiting
 * conversations, today's conversations and tokens, the running and waiting
 * lists, plan limits and today's list, in cards the user reorders, resizes,
 * removes and adds back (per device). Two columns on a phone, four on a
 * wide window. Tokens count only conversations opened on this device: the
 * backend keeps no usage totals.
 */
export default function HomeScreen() {
  const t = useT();
  const openDetail = useOpenDetail();
  const { wide } = useWideLayout();
  const { profiles } = useBackends();
  const paired = useMemo(() => profiles.filter((profile) => isPaired(profile) && !profile.disabled), [profiles]);
  const all = useStore(conversationList.byBackend);
  const seen = useSeen();
  const usage = useStore(usageLog.byBackend);
  const layout = useStore(homeLayout.layout);
  const plans = usePlanLimits(paired);
  const [editing, setEditing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);

  const conversations = useMemo(() => Object.values(all).flatMap((data) => data.conversations), [all]);
  const summary = useMemo(() => homeSummary({ conversations, seen, usage, now }), [conversations, seen, usage, now]);
  const workspaceNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const [backendId, data] of Object.entries(all)) for (const workspace of data.workspaces) names.set(`${backendId}:${workspace.id}`, workspace.name);
    return names;
  }, [all]);
  const subtitle = (item: ConversationItem) => [
    workspaceNames.get(`${item.backendId}:${item.workspaceId}`) ?? '',
    providerDisplayName(item.provider),
    paired.length > 1 ? paired.find((profile) => profile.id === item.backendId)?.name ?? '' : '',
  ].filter(Boolean).join(' · ');
  const open = (item: ConversationItem) => openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: item.backendId, conversationId: item.id } });
  const empty = (key: MessageKey) => <Text size="sm" className="text-muted-foreground">{t(key)}</Text>;

  const widgets: Record<HomeWidgetId, { title: string; body: ReactNode }> = {
    'running-count': { title: t('home.running'), body: <Stat value={String(summary.running.length)} /> },
    'waiting-count': { title: t('home.waiting'), body: <Stat value={String(summary.waiting.length)} /> },
    'today-count': { title: t('home.todayConversations'), body: <Stat value={String(summary.today.length)} /> },
    'today-tokens': { title: t('home.todayTokens'), body: <Stat value={formatTokens(summary.todayTokens)} /> },
    running: {
      title: t('home.running'),
      body: summary.running.length
        ? summary.running.map((item) => <ConversationLine key={`${item.backendId}:${item.id}`} item={item} subtitle={subtitle(item)} trailing={<Tag tone="accent">{t('sidebar.running')}</Tag>} onOpen={() => open(item)} />)
        : empty('home.runningEmpty'),
    },
    waiting: {
      title: t('home.waiting'),
      body: summary.waiting.length
        ? summary.waiting.map(({ item, reason }) => (
          <ConversationLine
            key={`${item.backendId}:${item.id}`}
            item={item}
            subtitle={subtitle(item)}
            trailing={<Tag tone={reason === 'unread' ? 'default' : 'warning'}>{t(WAITING_KEYS[reason])}</Tag>}
            onOpen={() => open(item)}
          />
        ))
        : empty('home.waitingEmpty'),
    },
    limits: { title: t('home.limits'), body: <PlanLimits plans={plans} showBackend={paired.length > 1} /> },
    today: {
      title: t('home.todayList'),
      body: summary.today.length
        ? summary.today.map((row) => (
          <ConversationLine
            key={`${row.item.backendId}:${row.item.id}`}
            item={row.item}
            subtitle={subtitle(row.item)}
            trailing={(
              <View className="items-end">
                <Text size="xs" className="text-muted-foreground">{t('home.turns', { count: row.turns })}</Text>
                <Text size="xs" className="text-muted-foreground">{formatTokens(row.tokens)}</Text>
              </View>
            )}
            onOpen={() => open(row.item)}
          />
        ))
        : empty('home.todayEmpty'),
    },
  };

  const columns = wide ? HOME_COLUMNS : 2;
  const shown = layout.filter((item) => !item.hidden);
  const removed = layout.filter((item) => item.hidden);

  return (
    <>
      <Stack.Screen
        options={{
          title: t('sidebar.home'),
          headerRight: () => (
            <Button size="sm" variant={editing ? 'default' : 'ghost'} onPress={() => setEditing((value) => !value)}>
              <ButtonText>{editing ? t('common.done') : t('home.customize')}</ButtonText>
            </Button>
          ),
        }}
      />
      <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="p-2.5 pb-10">
        {editing ? (
          <View className="gap-2 px-1.5 pb-2">
            <Text size="sm" className="text-muted-foreground">{t('home.editHintPhone')}</Text>
            <View className="flex-row flex-wrap gap-2">
              {removed.length ? <Text size="sm" className="self-center font-medium">{t('home.addCards')}</Text> : null}
              {removed.map((item) => (
                <Button key={item.id} size="sm" variant="outline" onPress={() => homeLayout.show(item.id)}>
                  <Icon name="add" size={14} className="text-foreground" />
                  <ButtonText>{item.id.endsWith('-count') ? t('home.countCard', { name: widgets[item.id].title }) : widgets[item.id].title}</ButtonText>
                </Button>
              ))}
              <Button size="sm" variant="ghost" onPress={() => homeLayout.reset()}><ButtonText>{t('home.reset')}</ButtonText></Button>
            </View>
          </View>
        ) : null}
        {!shown.length ? (
          <View className="items-center gap-1 py-10">
            <Text className="font-medium">{t('home.emptyTitle')}</Text>
            <Text size="sm" className="text-muted-foreground">{t('home.emptyHint')}</Text>
          </View>
        ) : null}
        <View className="flex-row flex-wrap">
          {shown.map((item, index) => {
            const span = Math.min(item.span, columns);
            const next = item.span >= HOME_COLUMNS ? 1 : item.span * 2 > HOME_COLUMNS ? HOME_COLUMNS : item.span * 2;
            return (
              <View key={item.id} className="p-1.5" style={{ width: `${(span / columns) * 100}%` }}>
                <WidgetFrame
                  title={widgets[item.id].title}
                  editing={editing}
                  canUp={index > 0}
                  canDown={index < shown.length - 1}
                  span={item.span}
                  onUp={() => homeLayout.move(item.id, -1)}
                  onDown={() => homeLayout.move(item.id, 1)}
                  onWidth={() => homeLayout.setSpan(item.id, next)}
                  onRemove={() => homeLayout.hide(item.id)}
                >
                  {widgets[item.id].body}
                </WidgetFrame>
              </View>
            );
          })}
        </View>
        <Text size="xs" className="px-1.5 pt-2 text-muted-foreground">{t('home.tokensHint')}</Text>
      </ScrollView>
    </>
  );
}
