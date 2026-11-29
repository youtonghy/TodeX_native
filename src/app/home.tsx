import { providerDisplayName } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { Button } from '../components/beui/beui/components/button';
import { UsageBudget, type UsageBudgetCopy, type UsagePeriod } from '../components/beui/premium/blocks/usage-budget';
import type { AgentInboxCopy, AgentTask } from '../components/beui/premium/screens/agent-inbox';
import { ProviderIcon } from '../components/conversations/sidebar-icons';
import { formatTokens, relativeTime } from '../components/format';
import { HomeWidget } from '../components/home/home-widget';
import { PlanLimits, usePlanLimits } from '../components/home/plan-limits';
import { TaskListCard } from '../components/home/task-list-card';
import { HourlyUsage, TokenShares, type TokenShareTab } from '../components/home/usage-cards';
import { iconSource } from '../components/icon';
import { useOpenDetail } from '../components/layout/use-open-detail';
import { Text } from '../components/text';
import { useThemeColors } from '../components/use-theme-colors';
import { useT } from '../i18n';
import { conversationList, usageLog } from '../session';
import { isPaired } from '../session/backends';
import { conversationKey, listedConversation, type ConversationItem } from '../session/conversations';
import { effectiveSpan, HOME_LIST_WIDGETS, homeColumns, homeLayout, nextSpan, type HomeWidgetId } from '../session/homeLayout';
import { homeSummary } from '../session/homeSummary';
import { useStore } from '../session/store';
import { startOfDay, UNKNOWN_MODEL, usageDay, usagePeriod } from '../session/usagePeriods';
import { useBackends } from '../session/useBackends';
import { useSeen } from '../session/useConversations';

const MINUTE = 60_000;

type Widget = {
  /** The card's name for the customize buttons, and its title unless `title` is set. */
  name: string;
  title?: string;
  count?: number;
  /** The content draws its own title (the usage card). */
  titled?: boolean;
  flush?: boolean;
  className?: string;
  bodyClassName?: string;
  body: (compact: boolean) => ReactNode;
};

/**
 * The home page (the desktop's `HomePanel`): cards of every backend's
 * running conversations, those waiting for the user and today's finished
 * ones (beUI Pro's agent inbox rows), then the counts, today's usage as on
 * the desktop (tokens per hour of a day, and today's shares by agent and by
 * model), the usage card (beUI Pro's usage budget, in tokens and without a
 * budget, for the week and the month) and plan limits. The
 * user reorders, resizes, compacts, removes and adds back the cards (per
 * device, `session/homeLayout.ts`). Two columns on a narrow page, four from
 * `HOME_WIDE_WIDTH`. Tokens count only conversations opened on this device:
 * the backend keeps no usage totals.
 */
export default function HomeScreen() {
  const t = useT();
  const openDetail = useOpenDetail();
  const { profiles } = useBackends();
  const paired = useMemo(() => profiles.filter((profile) => isPaired(profile) && !profile.disabled), [profiles]);
  const all = useStore(conversationList.byBackend);
  const seen = useSeen();
  const usage = useStore(usageLog.byBackend);
  const layout = useStore(homeLayout.layout);
  const plans = usePlanLimits(paired);
  const [iconColor, ...palette] = useThemeColors(['foreground', 'primary', 'success', 'warning', 'destructive', 'muted']);
  const [editing, setEditing] = useState(false);
  const screen = useWindowDimensions();
  const [pageWidth, setPageWidth] = useState(0);
  // The page's own width (beside the sidebar when wide); the window's until it is measured.
  const columns = homeColumns(pageWidth || screen.width);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);

  const conversations = useMemo(() => Object.values(all).flatMap((data) => data.conversations), [all]);
  const summary = useMemo(() => homeSummary({ conversations, seen, usage, now }), [conversations, seen, usage, now]);
  // The rows here show titles: decrypt theirs (titles are decrypted only once shown).
  useEffect(() => {
    for (const item of [...summary.running, ...summary.waiting.map((row) => row.item), ...summary.today.map((row) => row.item)]) {
      conversationList.wantTitles(item.backendId, [item.id]);
    }
  }, [summary]);
  const workspaceNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const [backendId, data] of Object.entries(all)) for (const workspace of data.workspaces) names.set(`${backendId}:${workspace.id}`, workspace.name);
    return names;
  }, [all]);

  const tasks = useMemo(() => {
    const byKey = new Map<string, ConversationItem>();
    const subtitle = (item: ConversationItem) => [
      workspaceNames.get(`${item.backendId}:${item.workspaceId}`) ?? '',
      providerDisplayName(item.provider),
      paired.length > 1 ? paired.find((profile) => profile.id === item.backendId)?.name ?? '' : '',
    ].filter(Boolean).join(' · ');
    const task = (item: ConversationItem, status: AgentTask['status'], line: string): AgentTask => {
      const key = conversationKey(item.backendId, item.id);
      byKey.set(key, item);
      return {
        id: key,
        title: item.title === null ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation'),
        kind: 'code',
        glyph: <ProviderIcon provider={item.provider} color={iconColor} size={17} />,
        status,
        ...(status === 'running' ? { step: line } : { result: line }),
        updated: relativeTime(item.updatedAt, now),
      };
    };
    const running = summary.running.map((item) => task(item, 'running', subtitle(item)));
    const waiting = summary.waiting.map(({ item, reason }) => (reason === 'permission'
      ? task(item, 'approval', subtitle(item))
      : task(item, reason === 'issue' ? 'failed' : 'done', `${t(reason === 'issue' ? 'sidebar.statusIssue' : 'sidebar.statusUnread')} · ${subtitle(item)}`)));
    // Today's conversations that are neither running nor waiting.
    const done = summary.today
      .filter((row) => !byKey.has(conversationKey(row.item.backendId, row.item.id)))
      .map((row) => task(row.item, 'done', [row.turns ? t('home.turns', { count: row.turns }) : '', row.tokens ? formatTokens(row.tokens) : '', subtitle(row.item)].filter(Boolean).join(' · ')));
    return { running, waiting, done, byKey };
  }, [summary, workspaceNames, paired, iconColor, now, t]);

  // Usage counts what the today tile counts: listed, non-private conversations.
  const include = useMemo(() => {
    const listedKeys = new Set(conversations.filter((item) => listedConversation(item) && !item.ephemeral).map((item) => conversationKey(item.backendId, item.id)));
    return (backendId: string, conversationId: string) => listedKeys.has(conversationKey(backendId, conversationId));
  }, [conversations]);

  // Today's usage, as the desktop's: tokens per hour of the picked day, and today's shares.
  const [dayOffset, setDayOffset] = useState(0);
  const today = startOfDay(now);
  const pickedDay = useMemo(() => usageDay(usage, today, dayOffset, include), [usage, today, dayOffset, include]);
  const shares = useMemo((): TokenShareTab[] => {
    const totals = dayOffset === 0 ? pickedDay : usageDay(usage, today, 0, include);
    return [
      { id: 'agents', label: 'Agent', items: totals.agents.map((share) => ({ id: share.id, label: providerDisplayName(share.id), tokens: share.tokens })) },
      { id: 'models', label: t('usage.modelLabel'), items: totals.models.map((share) => ({ id: share.id, label: share.id === UNKNOWN_MODEL ? t('usage.unknown') : share.id, tokens: share.tokens })) },
    ];
  }, [usage, today, dayOffset, pickedDay, include, t]);

  const periods = useMemo((): UsagePeriod[] => {
    return ([['week', 7, t('home.usageWeek')], ['month', 30, t('home.usageMonth')]] as const).map(([id, days, label]) => {
      const totals = usagePeriod(usage, now, days, include);
      return {
        id, label, budget: 0, step: 0, resets: '',
        days: totals.days.map((day) => {
          const date = new Date(day.start);
          return { label: String(date.getDate()), name: `${date.getMonth() + 1}/${date.getDate()}`, cost: day.tokens };
        }),
        models: totals.models.slice(0, 6).map((model, index) => ({
          id: model.model, name: model.model, color: palette[index % palette.length] ?? iconColor, cost: model.tokens, tokens: model.turns,
        })),
      };
    });
  }, [include, usage, now, palette, iconColor, t]);

  const inboxCopy = useMemo<AgentInboxCopy>(() => ({
    title: '',
    summary: '',
    filters: { all: t('home.filterAll'), running: t('home.running'), approval: t('home.filterApproval'), done: t('home.filterDone') },
    status: { queued: t('home.queued'), running: t('sidebar.running'), approval: t('home.waitPermission'), done: t('home.filterDone'), failed: t('sidebar.statusIssue') },
    review: t('home.review'),
    retry: '',
    stop: '',
    archive: '',
    empty: t('home.inboxEmpty'),
    newTask: '',
  }), [t]);
  const usageCopy = useMemo<UsageBudgetCopy>(() => ({
    title: t('home.usage'),
    of: () => '',
    used: () => '',
    near: '',
    over: '',
    today: t('home.todayTokens'),
    byModel: t('home.usageByModel'),
    limit: '',
    lower: '',
    raise: '',
    // Each model row's second line: the turns it ran.
    tokens: (count) => t('home.turns', { count: Number(count) }),
  }), [t]);

  const { byKey } = tasks;
  const open = useCallback((task: AgentTask) => {
    const item = byKey.get(task.id);
    if (item) openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: item.backendId, conversationId: item.id } });
  }, [byKey, openDetail]);

  const stat = (value: string) => <Text className="text-3xl font-semibold">{value}</Text>;
  const list = (group: readonly AgentTask[], empty: string) => function List(compact: boolean) {
    return <TaskListCard tasks={group} copy={inboxCopy} empty={empty} compact={compact} editing={editing} onOpen={open} />;
  };
  const widgets: Record<HomeWidgetId, Widget> = {
    running: { name: t('home.running'), count: tasks.running.length, flush: true, body: list(tasks.running, t('home.runningEmpty')) },
    waiting: { name: t('home.filterApproval'), count: tasks.waiting.length, flush: true, body: list(tasks.waiting, t('home.waitingEmpty')) },
    done: { name: t('home.filterDone'), count: tasks.done.length, flush: true, body: list(tasks.done, t('home.todayEmpty')) },
    // A count is titled by its statistic; "(count)" tells it from its list when adding cards back.
    'running-count': { name: t('home.countCard', { name: t('home.running') }), title: t('home.running'), body: () => stat(String(summary.running.length)) },
    'waiting-count': { name: t('home.countCard', { name: t('home.waiting') }), title: t('home.waiting'), body: () => stat(String(summary.waiting.length)) },
    'today-count': { name: t('home.todayConversations'), body: () => stat(String(summary.today.length)) },
    'today-tokens': { name: t('home.todayTokens'), body: () => stat(formatTokens(summary.todayTokens)) },
    hourly: {
      name: t('home.hourly'),
      body: () => {
        const date = new Date(pickedDay.start);
        return (
          <HourlyUsage
            hours={pickedDay.hours}
            total={pickedDay.total}
            periodLabel={dayOffset === 0 ? t('usage.today') : `${date.getMonth() + 1}/${date.getDate()}`}
            currentHour={dayOffset === 0 ? new Date(now).getHours() : null}
            onPrev={() => setDayOffset((offset) => offset - 1)}
            onNext={dayOffset < 0 ? () => setDayOffset((offset) => Math.min(0, offset + 1)) : undefined}
          />
        );
      },
    },
    shares: { name: t('usage.tokenShare'), body: () => <TokenShares tabs={shares} colors={palette} /> },
    usage: {
      name: t('home.usage'),
      titled: true,
      // beUI's usage card is drawn on the page background.
      className: 'bg-background',
      bodyClassName: 'p-4',
      body: () => (
        <View className="gap-3">
          <UsageBudget periods={periods} budgeted={false} formatMoney={formatTokens} copy={usageCopy} />
          <Text size="xs" className="text-muted">{t('home.tokensHint')}</Text>
        </View>
      ),
    },
    limits: { name: t('home.limits'), body: () => <PlanLimits plans={plans} showBackend={paired.length > 1} /> },
  };

  const shown = layout.filter((item) => !item.hidden);
  const removed = layout.filter((item) => item.hidden);

  return (
    <>
      <Stack.Screen
        options={{
          title: t('sidebar.home'),
          headerRight: () => (
            <Button className="self-center" size="sm" variant={editing ? 'primary' : 'ghost'} onPress={() => setEditing((value) => !value)}>
              {editing ? t('common.done') : t('home.customize')}
            </Button>
          ),
        }}
      />
      <ScrollView
        className="flex-1 bg-background"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="px-2.5 pb-10 pt-1"
        onLayout={(event) => setPageWidth(event.nativeEvent.layout.width)}
      >
        {editing ? (
          <View className="gap-2 px-1.5 pb-2">
            <Text size="sm" className="text-muted">{t('home.editHintPhone')}</Text>
            <View className="flex-row flex-wrap items-center gap-2">
              {removed.length ? <Text size="sm" className="font-medium">{t('home.addCards')}</Text> : null}
              {removed.map((item) => (
                <Button key={item.id} size="sm" variant="outline" onPress={() => homeLayout.show(item.id)} startIcon={iconSource('add')}>{widgets[item.id].name}</Button>
              ))}
              <Button size="sm" variant="ghost" onPress={() => homeLayout.reset()}>{t('home.reset')}</Button>
            </View>
          </View>
        ) : null}
        {!shown.length ? (
          <View className="items-center gap-1 py-10">
            <Text className="font-medium">{t('home.emptyTitle')}</Text>
            <Text size="sm" className="text-muted">{t('home.emptyHint')}</Text>
          </View>
        ) : null}
        <View className="flex-row flex-wrap">
          {shown.map((item, index) => {
            const widget = widgets[item.id];
            const span = effectiveSpan(item, columns);
            const next = nextSpan(item, columns);
            const compact = item.compact === true;
            return (
              <View key={item.id} className="p-1.5" style={{ width: `${(span / columns) * 100}%` }}>
                <HomeWidget
                  title={widget.title ?? widget.name}
                  name={widget.name}
                  count={widget.count}
                  titled={widget.titled}
                  flush={widget.flush}
                  className={widget.className}
                  bodyClassName={widget.bodyClassName}
                  editing={editing}
                  controls={{
                    canUp: index > 0,
                    canDown: index < shown.length - 1,
                    onUp: () => homeLayout.move(item.id, -1),
                    onDown: () => homeLayout.move(item.id, 1),
                    onRemove: () => homeLayout.hide(item.id),
                    ...(next === null ? {} : { sizeLabel: `${span}/${columns}`, onSize: () => homeLayout.setSpan(item.id, next) }),
                    ...(HOME_LIST_WIDGETS.includes(item.id) ? { compact, onCompact: () => homeLayout.setCompact(item.id, !compact) } : {}),
                  }}
                >
                  {widget.body(compact)}
                </HomeWidget>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </>
  );
}
