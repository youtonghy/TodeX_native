import { providerDisplayName } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ProviderIcon } from '../components/conversations/sidebar-icons';
import { PlanLimits, usePlanLimits } from '../components/home/plan-limits';
import { Icon } from '../components/icon';
import { useOpenDetail } from '../components/layout/use-open-detail';
import { useWideLayout } from '../components/layout/use-wide-layout';
import { Button, ButtonText } from '../components/ui/button';
import { Text } from '../components/ui/text';
import { useThemeColors } from '../components/use-theme-colors';
import { cx } from '../utils/cx';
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

type IconName = ComponentProps<typeof Icon>['name'];
type StatTone = 'default' | 'success' | 'warning';

function Stat({ value }: { value: string }) {
  return <Text variant="title-1" weight="semibold" className="tabular-nums">{value}</Text>;
}

const DOT_CLASS: Record<StatTone | 'accent', string> = {
  default: 'bg-text-tertiary',
  success: 'bg-success',
  warning: 'bg-warning',
  accent: 'bg-accent-500',
};

/** One conversation of a list card: its agent, title, where it runs, and a trailing status indicator. */
function ConversationLine({ item, subtitle, statusDot, statusLabel, trailing, onOpen }: {
  item: ConversationItem;
  subtitle: string;
  statusDot?: StatTone | 'accent';
  statusLabel?: string;
  trailing?: ReactNode;
  onOpen: () => void;
}) {
  const t = useT();
  const [iconColor] = useThemeColors(['text-secondary']);
  const title = item.title === null ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation');
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onOpen}
      className="min-h-11 flex-row items-center gap-2.5 rounded-xl px-2.5 py-2 active:bg-background-secondary-hover web:hover:bg-background-secondary-hover"
    >
      <ProviderIcon provider={item.provider} color={iconColor} size={18} />
      <View className="min-w-0 flex-1">
        <Text variant="body-2" weight="medium" numberOfLines={1} className="text-text-primary">{title}</Text>
        {subtitle ? <Text variant="caption-1" tone="secondary" numberOfLines={1}>{subtitle}</Text> : null}
      </View>
      {statusLabel ? (
        <View className="flex-row items-center gap-1.5">
          {statusDot ? <View className={`size-2 rounded-full ${DOT_CLASS[statusDot]}`} /> : null}
          <Text variant="body-2" tone="secondary" numberOfLines={1}>{statusLabel}</Text>
        </View>
      ) : trailing}
    </Pressable>
  );
}

const STAT_BADGE_CLASS: Record<StatTone, string> = {
  default: 'bg-background-tertiary-default',
  success: 'bg-success/15',
  warning: 'bg-warning/15',
};

const STAT_ICON_CLASS: Record<StatTone, string> = {
  default: 'text-foreground-icon-secondary',
  success: 'text-success',
  warning: 'text-warning',
};

/** A BoardUI borderless secondary-surface widget tile; while customizing it carries move, width and remove controls. */
function WidgetFrame({ title, icon, iconTone = 'default', badge, editing, canUp, canDown, span, onUp, onDown, onWidth, onRemove, children }: {
  title: string;
  icon?: IconName;
  iconTone?: StatTone;
  badge?: number;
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
    <View
      className={cx(
        'gap-2.5 rounded-2-5xl bg-background-secondary-default p-4',
        editing && 'border border-dashed border-accent-500/60'
      )}
    >
      <View className="flex-row items-center gap-2">
        {icon ? (
          <View className={cx('size-7 items-center justify-center rounded-lg', STAT_BADGE_CLASS[iconTone])}>
            <Icon name={icon} size={15} className={STAT_ICON_CLASS[iconTone]} />
          </View>
        ) : null}
        <Text
          variant={icon ? 'body-2' : 'body'}
          weight="medium"
          tone="secondary"
          numberOfLines={1}
          className="flex-1"
        >
          {title}
        </Text>
        {!editing && badge !== undefined && badge > 0 ? (
          <View className="rounded-full bg-background-tertiary-default px-2 py-0.5">
            <Text variant="caption-1" weight="medium" tone="secondary" className="tabular-nums">{badge}</Text>
          </View>
        ) : null}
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
    </View>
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
  const empty = (key: MessageKey) => <Text variant="body-2" tone="secondary">{t(key)}</Text>;

  const widgets: Record<HomeWidgetId, { title: string; icon?: IconName; iconTone?: StatTone; badge?: number; body: ReactNode }> = {
    'running-count': {
      title: t('home.running'),
      icon: 'play-circle-outline',
      iconTone: summary.running.length > 0 ? 'success' : 'default',
      body: <Stat value={String(summary.running.length)} />,
    },
    'waiting-count': {
      title: t('home.waiting'),
      icon: 'chatbubble-ellipses-outline',
      iconTone: summary.waiting.length > 0 ? 'warning' : 'default',
      body: <Stat value={String(summary.waiting.length)} />,
    },
    'today-count': {
      title: t('home.todayConversations'),
      icon: 'chatbubbles-outline',
      iconTone: 'default',
      body: <Stat value={String(summary.today.length)} />,
    },
    'today-tokens': {
      title: t('home.todayTokens'),
      icon: 'layers-outline',
      iconTone: 'default',
      body: <Stat value={formatTokens(summary.todayTokens)} />,
    },
    running: {
      title: t('home.running'),
      badge: summary.running.length,
      body: summary.running.length
        ? summary.running.map((item) => (
          <ConversationLine
            key={`${item.backendId}:${item.id}`}
            item={item}
            subtitle={subtitle(item)}
            statusDot="success"
            statusLabel={t('sidebar.running')}
            onOpen={() => open(item)}
          />
        ))
        : empty('home.runningEmpty'),
    },
    waiting: {
      title: t('home.waiting'),
      badge: summary.waiting.length,
      body: summary.waiting.length
        ? summary.waiting.map(({ item, reason }) => (
          <ConversationLine
            key={`${item.backendId}:${item.id}`}
            item={item}
            subtitle={subtitle(item)}
            statusDot={reason === 'unread' ? 'default' : 'warning'}
            statusLabel={t(WAITING_KEYS[reason])}
            onOpen={() => open(item)}
          />
        ))
        : empty('home.waitingEmpty'),
    },
    limits: { title: t('home.limits'), badge: plans?.length, body: <PlanLimits plans={plans} showBackend={paired.length > 1} /> },
    today: {
      title: t('home.todayList'),
      badge: summary.today.length,
      body: summary.today.length
        ? summary.today.map((row) => (
          <ConversationLine
            key={`${row.item.backendId}:${row.item.id}`}
            item={row.item}
            subtitle={subtitle(row.item)}
            trailing={(
              <View className="items-end">
                <Text variant="caption-1" tone="secondary" className="tabular-nums">{t('home.turns', { count: row.turns })}</Text>
                <Text variant="caption-1" tone="secondary" className="tabular-nums">{formatTokens(row.tokens)}</Text>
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
      <ScrollView className="flex-1 bg-background-full" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="p-3 pb-10">
        {editing ? (
          <View className="gap-2 px-1.5 pb-2">
            <Text variant="body-2" tone="secondary">{t('home.editHintPhone')}</Text>
            <View className="flex-row flex-wrap gap-2">
              {removed.length ? <Text variant="body-2" weight="medium" className="self-center">{t('home.addCards')}</Text> : null}
              {removed.map((item) => (
                <Button key={item.id} size="sm" variant="outline" onPress={() => homeLayout.show(item.id)}>
                  <Icon name="add" size={14} className="text-foreground-icon-primary" />
                  <ButtonText>{item.id.endsWith('-count') ? t('home.countCard', { name: widgets[item.id].title }) : widgets[item.id].title}</ButtonText>
                </Button>
              ))}
              <Button size="sm" variant="ghost" onPress={() => homeLayout.reset()}><ButtonText>{t('home.reset')}</ButtonText></Button>
            </View>
          </View>
        ) : null}
        {!shown.length ? (
          <View className="items-center gap-1 py-10">
            <Text variant="body" weight="medium">{t('home.emptyTitle')}</Text>
            <Text variant="body-2" tone="secondary">{t('home.emptyHint')}</Text>
          </View>
        ) : null}
        <View className="flex-row flex-wrap">
          {shown.map((item, index) => {
            const span = Math.min(item.span, columns);
            const next = item.span >= HOME_COLUMNS ? 1 : item.span * 2 > HOME_COLUMNS ? HOME_COLUMNS : item.span * 2;
            const widget = widgets[item.id];
            return (
              <View key={item.id} className="p-1.5" style={{ width: `${(span / columns) * 100}%` }}>
                <WidgetFrame
                  title={widget.title}
                  icon={widget.icon}
                  iconTone={widget.iconTone}
                  badge={widget.badge}
                  editing={editing}
                  canUp={index > 0}
                  canDown={index < shown.length - 1}
                  span={item.span}
                  onUp={() => homeLayout.move(item.id, -1)}
                  onDown={() => homeLayout.move(item.id, 1)}
                  onWidth={() => homeLayout.setSpan(item.id, next)}
                  onRemove={() => homeLayout.hide(item.id)}
                >
                  {widget.body}
                </WidgetFrame>
              </View>
            );
          })}
        </View>
        <Text variant="caption-1" tone="tertiary" className="px-1.5 pt-2">{t('home.tokensHint')}</Text>
      </ScrollView>
    </>
  );
}
