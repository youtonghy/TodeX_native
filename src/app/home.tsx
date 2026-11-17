import { providerDisplayName } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { AgentInbox, type AgentInboxCopy, type AgentTask } from '../components/beui/premium/screens/agent-inbox';
import { UsageBudget, type UsageBudgetCopy, type UsagePeriod } from '../components/beui/premium/blocks/usage-budget';
import { Card } from '../components/card';
import { ProviderIcon } from '../components/conversations/sidebar-icons';
import { relativeTime } from '../components/format';
import { PlanLimits, usePlanLimits } from '../components/home/plan-limits';
import { useOpenDetail } from '../components/layout/use-open-detail';
import { useWideLayout } from '../components/layout/use-wide-layout';
import { Text } from '../components/text';
import { useThemeColors } from '../components/use-theme-colors';
import { useT } from '../i18n';
import { conversationList, usageLog } from '../session';
import { isPaired } from '../session/backends';
import { conversationKey, listedConversation, type ConversationItem } from '../session/conversations';
import { homeSummary } from '../session/homeSummary';
import { useStore } from '../session/store';
import { usagePeriod } from '../session/usagePeriods';
import { useBackends } from '../session/useBackends';
import { useSeen } from '../session/useConversations';

const MINUTE = 60_000;

/** `1.2k`, `3.4M`: token counts as the desktop's home tiles show them. */
function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

function StatCard({ title, value }: { title: string; value: string }) {
  return (
    <Card size="sm" className="gap-1">
      <Text size="sm" numberOfLines={1} className="font-medium text-muted">{title}</Text>
      <Text className="text-3xl font-semibold">{value}</Text>
    </Card>
  );
}

/**
 * The home page (the desktop's `HomePanel`) on beUI Pro's agent inbox: the
 * counts of running and waiting conversations, today's conversations and
 * tokens, the usage card (beUI Pro's usage budget, in tokens and without a
 * budget) and plan limits, then every backend's running, waiting and today's
 * conversations, filtered by the inbox's tabs; a row opens its conversation.
 * Tokens count only conversations opened on this device: the backend keeps
 * no usage totals.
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
  const plans = usePlanLimits(paired);
  const [iconColor, ...palette] = useThemeColors(['foreground', 'primary', 'success', 'warning', 'destructive', 'muted']);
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
      // A workspace named by its path shows the last folder; the line is short.
      (workspaceNames.get(`${item.backendId}:${item.workspaceId}`) ?? '').split('/').filter(Boolean).pop() ?? '',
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
    const list: AgentTask[] = [
      ...summary.running.map((item) => task(item, 'running', subtitle(item))),
      ...summary.waiting.map(({ item, reason }) => (reason === 'permission'
        ? task(item, 'approval', subtitle(item))
        : task(item, reason === 'issue' ? 'failed' : 'done', `${t(reason === 'issue' ? 'sidebar.statusIssue' : 'sidebar.statusUnread')} · ${subtitle(item)}`))),
    ];
    const listed = new Set(list.map((item) => item.id));
    for (const row of summary.today) {
      if (listed.has(conversationKey(row.item.backendId, row.item.id))) continue;
      list.push(task(row.item, 'done', [row.turns ? t('home.turns', { count: row.turns }) : '', row.tokens ? formatTokens(row.tokens) : '', subtitle(row.item)].filter(Boolean).join(' · ')));
    }
    return { list, byKey };
  }, [summary, workspaceNames, paired, iconColor, now, t]);

  const periods = useMemo((): UsagePeriod[] => {
    const listedKeys = new Set(conversations.filter((item) => listedConversation(item) && !item.ephemeral).map((item) => conversationKey(item.backendId, item.id)));
    const include = (backendId: string, conversationId: string) => listedKeys.has(conversationKey(backendId, conversationId));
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
  }, [conversations, usage, now, palette, iconColor, t]);

  const inboxCopy = useMemo<AgentInboxCopy>(() => ({
    // The native header carries the title, the count cards the summary.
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

  const open = (task: AgentTask) => {
    const item = tasks.byKey.get(task.id);
    if (item) openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: item.backendId, conversationId: item.id } });
  };
  const stats = [
    { title: t('home.running'), value: String(summary.running.length) },
    { title: t('home.waiting'), value: String(summary.waiting.length) },
    { title: t('home.todayConversations'), value: String(summary.today.length) },
    { title: t('home.todayTokens'), value: formatTokens(summary.todayTokens) },
  ];

  return (
    <>
      <Stack.Screen options={{ title: t('sidebar.home') }} />
      <AgentInbox
        tasks={tasks.list}
        onTaskPress={open}
        onReview={open}
        copy={inboxCopy}
        scrollProps={{ contentInsetAdjustmentBehavior: 'automatic' }}
        header={(
          <View className="gap-3 px-4 pb-4">
            <View className="flex-row flex-wrap" style={{ marginHorizontal: -6 }}>
              {stats.map((stat) => (
                <View key={stat.title} className="p-1.5" style={{ width: wide ? '25%' : '50%' }}>
                  <StatCard title={stat.title} value={stat.value} />
                </View>
              ))}
            </View>
            {/* beUI's usage card is drawn on the page background. */}
            <View className="rounded-3xl border border-border bg-background p-4">
              <UsageBudget periods={periods} budgeted={false} formatMoney={formatTokens} copy={usageCopy} />
            </View>
            <Card className="gap-2">
              <Text size="sm" className="font-medium text-muted">{t('home.limits')}</Text>
              <PlanLimits plans={plans} showBackend={paired.length > 1} />
            </Card>
            <Text size="xs" className="px-1 text-muted">{t('home.tokensHint')}</Text>
          </View>
        )}
      />
    </>
  );
}
