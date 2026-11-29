import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { DailyChart } from '@todex/beui/premium/blocks/usage-budget/daily-chart';
import { formatUsageTokens } from '../format';
import { iconSource } from '../icon';
import { Text } from '../text';
import { useT } from '../../i18n';

const hourName = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/**
 * Tokens per hour of one day (the desktop's `hourly` card, `AgentsChartCard`):
 * the day's total, a pill stepping back day by day, and beUI Pro's usage bars,
 * scrubbed to read an hour. Today starts on the current hour, an earlier day
 * on its busiest one.
 */
export function HourlyUsage({ hours, total, periodLabel, currentHour, onPrev, onNext }: {
  hours: readonly number[];
  total: number;
  /** "Today", or the day's date. */
  periodLabel: string;
  /** The hour now when the day is today; null for an earlier day. */
  currentHour: number | null;
  onPrev: () => void;
  /** Absent on today: there is no later day. */
  onNext?: () => void;
}) {
  const t = useT();
  const reduce = useReducedMotionPreference();
  const days = useMemo(() => hours.map((tokens, hour) => ({ label: String(hour), name: hourName(hour), cost: tokens })), [hours]);
  const last = hours.length - 1;
  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text size="2xl" numberOfLines={1} className="shrink font-semibold" style={{ fontVariant: ['tabular-nums'] }}>{formatUsageTokens(total)}</Text>
        <View className="flex-row items-center">
          <Button size="icon" variant="ghost" accessibilityLabel={t('home.previousDay')} onPress={onPrev} icon={iconSource('chevron-back')} />
          <Text size="sm" className="min-w-12 text-center text-muted">{periodLabel}</Text>
          <Button size="icon" variant="ghost" disabled={!onNext} accessibilityLabel={t('home.nextDay')} onPress={onNext} icon={iconSource('chevron-forward')} />
        </View>
      </View>
      <DailyChart
        days={days}
        initial={currentHour ?? hours.indexOf(Math.max(...hours))}
        formatMoney={formatUsageTokens}
        todayLabel={hourName(last)}
        reduce={reduce}
      />
      <View className="flex-row justify-between" importantForAccessibility="no-hide-descendants">
        <Text size="xs" className="text-muted">{hourName(0)}</Text>
        <Text size="xs" className="text-muted">{hourName(last)}</Text>
      </View>
    </View>
  );
}

export type TokenShareItem = { id: string; label: string; tokens: number };
export type TokenShareTab = { id: string; label: string; items: readonly TokenShareItem[] };

/** Rows a tab shows; the rest stay out, as the desktop's card folds them. */
const SHARE_ROWS = 6;

/** Whole percents, "<0.5%" for a sliver (the desktop's `BarListCard`). */
function shareLabel(value: number, total: number): string {
  if (total <= 0 || value <= 0) return '0%';
  const percent = (value / total) * 100;
  return percent < 0.5 ? '<0.5%' : `${Math.round(percent)}%`;
}

/**
 * Today's tokens split by agent or by model (the desktop's `shares` card, a
 * `BarListCard`): a tab per split, and a row per item whose tinted bar is its
 * size against the largest.
 */
export function TokenShares({ tabs, colors }: { tabs: readonly TokenShareTab[]; colors: readonly string[] }) {
  const t = useT();
  const [tabId, setTabId] = useState(tabs[0]?.id ?? '');
  const tab = tabs.find((item) => item.id === tabId) ?? tabs[0];
  if (!tab || !tab.items.length) return <Text size="sm" className="py-6 text-center text-muted">{t('usage.emptyTitle')}</Text>;
  const total = tab.items.reduce((sum, item) => sum + item.tokens, 0);
  const top = Math.max(...tab.items.map((item) => item.tokens), 1);
  return (
    <View className="gap-3">
      <Tabs value={tab.id} onValueChange={setTabId}>
        <TabsList>
          {tabs.map((item) => <TabsTrigger key={item.id} value={item.id}>{item.label}</TabsTrigger>)}
        </TabsList>
      </Tabs>
      <View className="gap-1">
        {tab.items.slice(0, SHARE_ROWS).map((item, index) => {
          const color = colors[index % colors.length];
          const share = shareLabel(item.tokens, total);
          return (
            <View
              key={item.id}
              accessible
              accessibilityLabel={`${item.label}, ${formatUsageTokens(item.tokens)}, ${share}`}
              className="h-9 justify-center overflow-hidden rounded-lg"
            >
              <View className="absolute bottom-0 left-0 top-0 rounded-lg opacity-25" style={{ width: `${(item.tokens / top) * 100}%`, backgroundColor: color }} />
              <View className="flex-row items-center gap-2 px-2.5">
                <View className="size-2 rounded-full" style={{ backgroundColor: color }} />
                <Text size="sm" numberOfLines={1} className="flex-1">{item.label}</Text>
                <Text size="sm" className="font-medium" style={{ fontVariant: ['tabular-nums'] }}>{formatUsageTokens(item.tokens)}</Text>
                <Text size="xs" className="w-11 text-right text-muted" style={{ fontVariant: ['tabular-nums'] }}>{share}</Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}
