import { providerDisplayName } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { DailyChart } from '@todex/beui/premium/blocks/usage-budget/daily-chart';
import { formatUsageTokens } from '../components/format';
import { TokenShares, type TokenShareTab } from '../components/home/usage-cards';
import { iconSource } from '../components/icon';
import { ProgressRing } from '../components/progress-ring';
import { SelectMenu } from '../components/settings/select-menu';
import { Tag } from '../components/tag';
import { Text } from '../components/text';
import { ActivityHeatmap, CompositionBar, HourGrid, ModelUsageChart, shortDate, type CompositionPart } from '../components/usage/usage-charts';
import { useNow } from '../components/use-now';
import { useThemeColors } from '../components/use-theme-colors';
import { getLocale, useT, type MessageKey } from '../i18n';
import { conversationList, usageLog } from '../session';
import { conversationKey } from '../session/conversations';
import { useStore } from '../session/store';
import { UNKNOWN_MODEL } from '../session/usagePeriods';
import {
  activeDays, ALL, allUsageRecords, cacheHitRate, dailyUsage, filterUsage, heatmapCells, HOUR_BUCKETS, modelUsageByAgent,
  monthConversations, oldestUsage, periodUsage, USAGE_PERIODS, usageFilterOptions, usageLeader, usageShares, usageTotals,
  type PeriodUsage, type UsagePeriod,
} from '../session/usageStats';

const PERIOD_LABELS: Record<UsagePeriod, MessageKey> = { 7: 'usage.last7Days', 30: 'usage.last30Days', 90: 'usage.last90Days' };
/** Past this many days the daily bars are summed per week, so each stays wide enough to touch. */
const WEEKLY_FROM = 60;

function Section({ title, right, children }: { title?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <View className="gap-3 rounded-2xl border border-border bg-surface p-4">
      {title || right ? (
        <View className="flex-row items-center justify-between gap-2">
          {title ? <Text size="sm" className="shrink font-medium text-muted">{title}</Text> : <View />}
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

const agentName = (id: string, unknown: string) => (id === UNKNOWN_MODEL ? unknown : providerDisplayName(id));
const modelName = (id: string, unknown: string) => (id === UNKNOWN_MODEL || !id ? unknown : id);
const signedPercent = (fraction: number) => `${fraction >= 0 ? '+' : '−'}${Math.round(Math.abs(fraction) * 100)}%`;

/** Bars of a period: one per day, or per week (oldest first, the last one ending today) for long periods. */
function periodBars(period: PeriodUsage, todayLabel: string) {
  if (period.days < WEEKLY_FROM) {
    return period.daily.map((day) => ({
      label: day.date.toLocaleDateString(getLocale(), { weekday: 'narrow' }),
      name: shortDate(day.date),
      cost: day.total,
    }));
  }
  const weeks: { label: string; name: string; cost: number }[] = [];
  for (let end = period.daily.length; end > 0; end -= 7) {
    const days = period.daily.slice(Math.max(0, end - 7), end);
    const first = days[0];
    const last = days.at(-1);
    if (!first || !last) continue;
    weeks.unshift({ label: '', name: `${shortDate(first.date)} – ${shortDate(last.date)}`, cost: days.reduce((sum, day) => sum + day.total, 0) });
  }
  const latest = weeks.at(-1);
  if (latest) latest.name = `${latest.name.split(' – ')[0] ?? ''} – ${todayLabel}`;
  return weeks;
}

/**
 * Usage statistics (the desktop's `ProfilePanel`), opened from the home
 * page's usage cards: totals with the cache hit rate, the 38-week activity
 * heatmap, the last 30 days at a glance (active days, cache hit rate, top
 * agent or model), active conversations per month, and for 7, 30 or 90 days
 * the tokens per day, their composition and the active hours; then the
 * token shares. Filtered by agent and model. Counts only what `UsageLog`
 * recorded on this device (conversations opened here; private ones never),
 * so the page says since when.
 */
export default function UsageScreen() {
  const t = useT();
  const reduce = useReducedMotionPreference();
  const usage = useStore(usageLog.byBackend);
  const lists = useStore(conversationList.byBackend);
  const now = useNow(true);
  const palette = useThemeColors(['primary', 'success', 'warning', 'destructive', 'muted']);
  const [provider, setProvider] = useState<string>(ALL);
  const [model, setModel] = useState<string>(ALL);
  const [period, setPeriod] = useState<UsagePeriod>(30);
  const [monthOffset, setMonthOffset] = useState(0);

  // Private conversations stay out, as on the home page.
  const privateKeys = useMemo(() => new Set(Object.values(lists).flatMap((data) => data.conversations)
    .filter((item) => item.ephemeral).map((item) => conversationKey(item.backendId, item.id))), [lists]);
  const records = useMemo(() => allUsageRecords(usage, (backendId, id) => !privateKeys.has(conversationKey(backendId, id))), [usage, privateKeys]);
  const options = useMemo(() => usageFilterOptions(records, provider), [records, provider]);
  const pickedModel = model === ALL || options.models.includes(model) ? model : ALL;
  const filtered = useMemo(() => filterUsage(records, { provider, model: pickedModel }), [records, provider, pickedModel]);

  const dayStart = new Date(now).setHours(0, 0, 0, 0);
  const today = useMemo(() => new Date(dayStart), [dayStart]);
  const totals = useMemo(() => usageTotals(filtered), [filtered]);
  const cacheRate = useMemo(() => cacheHitRate(filtered), [filtered]);
  const leader = useMemo(() => usageLeader(filtered, provider === ALL ? 'provider' : 'model'), [filtered, provider]);
  const daily = useMemo(() => dailyUsage(filtered), [filtered]);
  const cells = useMemo(() => heatmapCells(daily.tokens, today), [daily, today]);
  const periodData = useMemo(() => periodUsage(filtered, daily, today, period), [filtered, daily, today, period]);
  const month = useMemo(() => monthConversations(daily, today, monthOffset), [daily, today, monthOffset]);
  const shares = useMemo(() => usageShares(filtered), [filtered]);
  const since = useMemo(() => oldestUsage(records), [records]);

  const unknown = t('usage.unknown');
  const shareTabs = useMemo((): TokenShareTab[] => [
    { id: 'models', label: t('usage.modelLabel'), items: shares.models.map((item) => ({ id: item.id, label: modelName(item.id, unknown), tokens: item.tokens })) },
    { id: 'agents', label: 'Agent', items: shares.agents.map((item) => ({ id: item.id, label: agentName(item.id, unknown), tokens: item.tokens })) },
  ], [shares, t, unknown]);
  const modelUsage = useMemo(
    () => modelUsageByAgent(filtered, today, 30).map((item) => ({
      provider: item.provider,
      label: agentName(item.provider, unknown),
      total: item.total,
      models: item.models.map((entry) => ({ model: entry.model, label: modelName(entry.model, unknown), tokens: entry.tokens })),
    })),
    [filtered, today, unknown],
  );
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, index) => new Date(2024, 0, 1 + index).toLocaleDateString(getLocale(), { weekday: 'short' })), []);
  const hourColumns = HOUR_BUCKETS.map((hour) => t('usage.hourLabel', { hour }));
  const parts: CompositionPart[] = [
    { key: 'input', label: t('usage.inputLabel') },
    { key: 'output', label: t('usage.outputLabel') },
    { key: 'cacheRead', label: t('usage.cacheReadLabel') },
    { key: 'cacheWrite', label: t('usage.cacheWriteLabel') },
  ];

  const active = activeDays(daily, today);
  const leaderShare = totals.totalTokens ? Math.round((leader.tokens / totals.totalTokens) * 100) : 0;
  const leaderName = provider === ALL ? agentName(leader.id, unknown) : modelName(leader.id, unknown);
  const rings = [
    { label: t('usage.activeDays'), value: t('usage.activeDaysValue', { count: active }), progress: active / 30 },
    { label: t('usage.cacheHitRateLabel'), value: cacheRate === null ? t('usage.none') : `${cacheRate}%`, progress: (cacheRate ?? 0) / 100 },
    { label: provider === ALL ? t('usage.topAgent') : t('usage.topModel'), value: leader.tokens ? `${leaderName} · ${leaderShare}%` : t('usage.none'), progress: leaderShare / 100 },
  ];

  // This month's bars end today; an earlier month shows all its days.
  const monthDays = monthOffset === 0 ? month.days.filter((day) => day.date <= today) : month.days;
  const monthBars = monthDays.map((day) => ({ label: String(day.date.getDate()), name: shortDate(day.date), cost: day.count }));
  const lastMonthDay = monthDays.at(-1);
  const monthLabel = month.month.toLocaleDateString(getLocale(), { year: month.month.getFullYear() === today.getFullYear() ? undefined : 'numeric', month: 'long' });
  const bars = useMemo(() => periodBars(periodData, t('usage.today')), [periodData, t]);

  const agentOptions = [{ id: ALL, label: t('usage.allAgents') }, ...options.providers.map((id) => ({ id, label: agentName(id, unknown) }))];
  const modelOptions = [{ id: ALL, label: t('usage.allModels') }, ...options.models.map((id) => ({ id, label: modelName(id, unknown) }))];

  return (
    <>
      <Stack.Screen options={{ title: t('usage.title') }} />
      <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="gap-3 px-4 pb-10 pt-2">
        <View className="flex-row flex-wrap gap-2">
          <SelectMenu label="Agent" value={provider} options={agentOptions} onChange={(next) => { setProvider(next); setModel(ALL); }} />
          <SelectMenu label={t('usage.modelLabel')} value={pickedModel} options={modelOptions} onChange={setModel} />
        </View>

        <Section>
          <View className="flex-row items-center justify-between gap-2">
            <Text size="sm" className="font-medium text-muted">{t('usage.totalLabel')}</Text>
            {cacheRate === null ? null : <Tag tone="accent">{t('usage.cacheChip', { rate: cacheRate })}</Tag>}
          </View>
          <Text className="text-3xl font-semibold" style={{ fontVariant: ['tabular-nums'] }}>{formatUsageTokens(totals.totalTokens)}</Text>
          <Text size="sm" className="text-muted">
            {t('usage.profileSummary', { records: filtered.length, models: new Set(filtered.map((record) => record.model)).size })}
          </Text>
          <View className="flex-row flex-wrap">
            {([
              ['usage.inputLabel', totals.inputTokens],
              ['usage.outputLabel', totals.outputTokens],
              ['usage.cacheReadLabel', totals.cachedInputTokens],
              ['usage.cacheWriteLabel', totals.cacheWriteTokens],
            ] as const).map(([label, value]) => (
              <View key={label} className="w-1/2 gap-0.5 py-1.5">
                <Text className="font-semibold" style={{ fontVariant: ['tabular-nums'] }}>{formatUsageTokens(value)}</Text>
                <Text size="xs" className="text-muted">{t(label)}</Text>
              </View>
            ))}
          </View>
          {since ? <Text size="xs" className="text-muted">{t('usage.since', { date: new Date(since).toLocaleDateString(getLocale(), { year: 'numeric', month: 'short', day: 'numeric' }) })}</Text> : null}
        </Section>

        {!filtered.length ? (
          <View className="items-center gap-1 py-10">
            <Text className="font-medium">{t('usage.emptyTitle')}</Text>
            <Text size="sm" className="text-center text-muted">{t('usage.emptyHint')}</Text>
          </View>
        ) : (
          <>
            <Section title={t('usage.activity')}>
              <ActivityHeatmap cells={cells} />
            </Section>

            <Section title={t('usage.overview')}>
              <View className="flex-row gap-2">
                {rings.map((ring) => (
                  <View key={ring.label} className="flex-1 items-center gap-1.5">
                    <ProgressRing value={ring.progress} size={56} strokeWidth={5} accessibilityLabel={`${ring.label}, ${ring.value}`} />
                    <Text size="sm" numberOfLines={2} className="text-center font-medium">{ring.value}</Text>
                    <Text size="xs" numberOfLines={2} className="text-center text-muted">{ring.label}</Text>
                  </View>
                ))}
              </View>
            </Section>

            <Section
              title={t('usage.activeConversations')}
              right={(
                <View className="flex-row items-center">
                  <Button size="icon" variant="ghost" accessibilityLabel={t('usage.previousMonth')} onPress={() => setMonthOffset((offset) => offset - 1)} icon={iconSource('chevron-back')} />
                  <Text size="sm" className="text-muted">{monthLabel}</Text>
                  <Button size="icon" variant="ghost" disabled={monthOffset === 0} accessibilityLabel={t('usage.nextMonth')} onPress={() => setMonthOffset((offset) => Math.min(0, offset + 1))} icon={iconSource('chevron-forward')} />
                </View>
              )}
            >
              <Text className="text-2xl font-semibold">{t('usage.conversationCount', { count: month.total })}</Text>
              {monthBars.length ? (
                <DailyChart
                  days={monthBars}
                  formatMoney={(count) => t('usage.conversationCount', { count })}
                  todayLabel={monthOffset === 0 ? t('usage.today') : lastMonthDay ? shortDate(lastMonthDay.date) : ''}
                  reduce={reduce}
                />
              ) : null}
            </Section>

            <Tabs value={String(period)} onValueChange={(value) => setPeriod(USAGE_PERIODS.find((days) => String(days) === value) ?? 30)}>
              <TabsList>
                {USAGE_PERIODS.map((days) => <TabsTrigger key={days} value={String(days)}>{t(PERIOD_LABELS[days])}</TabsTrigger>)}
              </TabsList>
            </Tabs>

            <Section
              title={t(periodData.days < WEEKLY_FROM ? 'usage.dailyTokens' : 'usage.weeklyTokens')}
              right={periodData.delta === undefined ? null : (
                <Tag tone={periodData.delta >= 0 ? 'success' : 'warning'}>{t('usage.vsPrevious', { change: signedPercent(periodData.delta) })}</Tag>
              )}
            >
              <Text className="text-2xl font-semibold" style={{ fontVariant: ['tabular-nums'] }}>{formatUsageTokens(periodData.total)}</Text>
              <DailyChart days={bars} formatMoney={formatUsageTokens} todayLabel={periodData.days < WEEKLY_FROM ? t('usage.today') : bars.at(-1)?.name ?? ''} reduce={reduce} />
            </Section>

            <Section title={t('usage.composition')}>
              <CompositionBar composition={periodData.composition} parts={parts} colors={palette} />
            </Section>

            <Section title={t('usage.activeHours')}>
              <HourGrid rows={weekdays.map((label, index) => ({ label, values: periodData.hours[index] ?? [] }))} columns={hourColumns} />
            </Section>

            <Section title={t('usage.tokenShare')}>
              <TokenShares tabs={shareTabs} colors={palette} />
            </Section>

            {modelUsage.length ? (
              <Section title={t('usage.last30Days')}>
                <ModelUsageChart rows={modelUsage} colors={palette} />
              </Section>
            ) : null}
          </>
        )}
      </ScrollView>
    </>
  );
}
