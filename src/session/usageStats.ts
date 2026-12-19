import { usageTotalTokens } from '@todex/protocol/conversationRuntime';
import type { UsageRecord } from '@todex/protocol/mobileParity';

// The usage statistics page's figures, ported from the desktop's
// `screens/ProfilePanel.tsx` (its `dailyUsage`, `heatmapCells`,
// `compositionRanges`, `hourRanges`, `usageRanking` and the overview rings)
// as plain functions over the records `UsageLog` keeps. Labels and dates are
// left to the screen.

/** The activity heatmap: 38 week columns × 7 weekday rows, ending this week. */
export const HEATMAP_WEEKS = 38;
/** Selectable periods of the composition, daily and hour charts, in days. */
export const USAGE_PERIODS = [7, 30, 90] as const;
export type UsagePeriod = (typeof USAGE_PERIODS)[number];
/** Two-hour columns of the activity-by-hour grid, by starting hour. */
export const HOUR_BUCKETS = Array.from({ length: 12 }, (_, index) => index * 2);

export type UsageTotals = {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens: number;
};

export type Composition = { input: number; output: number; cacheRead: number; cacheWrite: number };
const EMPTY_COMPOSITION: Composition = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

/** Local calendar day key, YYYY-MM-DD (the desktop's `usageFormat.dayKey`). */
export function dayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Every backend's records in one list, private conversations left out by `include`. */
export function allUsageRecords(
  usage: Readonly<Record<string, readonly UsageRecord[]>>,
  include: (backendId: string, conversationId: string) => boolean = () => true,
): UsageRecord[] {
  return Object.entries(usage).flatMap(([backendId, records]) => records.filter((record) => include(backendId, record.conversationId)));
}

export type UsageFilter = { provider: string; model: string };
export const ALL = 'all';

/** The agents seen, and the models seen under the picked agent (sorted), for the filters. */
export function usageFilterOptions(records: readonly UsageRecord[], provider: string): { providers: string[]; models: string[] } {
  const providers = [...new Set(records.map((record) => record.provider))].sort();
  const models = [...new Set(records.filter((record) => provider === ALL || record.provider === provider).map((record) => record.model))].sort();
  return { providers, models };
}

export function filterUsage(records: readonly UsageRecord[], filter: UsageFilter): UsageRecord[] {
  return records.filter((record) => (filter.provider === ALL || record.provider === filter.provider)
    && (filter.model === ALL || record.model === filter.model));
}

export function usageTotals(records: readonly UsageRecord[]): UsageTotals {
  const totals: UsageTotals = { totalTokens: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };
  for (const record of records) {
    totals.totalTokens += usageTotalTokens(record);
    totals.inputTokens += record.inputTokens;
    totals.outputTokens += record.outputTokens;
    totals.cachedInputTokens += record.cachedInputTokens;
    totals.cacheWriteTokens += record.cacheWriteTokens;
  }
  return totals;
}

/**
 * Cache reads against all input, in whole percents, over the records whose
 * cache semantics are known (`included` caches are part of input,
 * `additional` ones come on top); null without any.
 */
export function cacheHitRate(records: readonly UsageRecord[]): number | null {
  let base = 0;
  let read = 0;
  for (const record of records) {
    if (record.cacheSemantics !== 'included' && record.cacheSemantics !== 'additional') continue;
    base += record.inputTokens + (record.cacheSemantics === 'additional' ? record.cachedInputTokens + record.cacheWriteTokens : 0);
    read += record.cachedInputTokens;
  }
  return base ? Math.min(100, Math.round((read / base) * 100)) : null;
}

/** The agent (or, with one agent picked, the model) with the most tokens. */
export function usageLeader(records: readonly UsageRecord[], by: 'provider' | 'model'): { id: string; tokens: number } {
  const values = new Map<string, number>();
  for (const record of records) values.set(record[by], (values.get(record[by]) ?? 0) + usageTotalTokens(record));
  const [id, tokens] = [...values].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
  return { id, tokens };
}

export type DailyUsage = {
  tokens: Map<string, number>;
  composition: Map<string, Composition>;
  conversations: Map<string, Set<string>>;
};

/** Daily token totals, their composition and the conversations seen each day.
 * Cache tokens only stack on top of input where the agent reports them
 * separately (`additional`); `included` caches are already part of input. */
export function dailyUsage(records: readonly UsageRecord[]): DailyUsage {
  const tokens = new Map<string, number>();
  const composition = new Map<string, Composition>();
  const conversations = new Map<string, Set<string>>();
  for (const record of records) {
    const key = dayKey(new Date(record.updatedAt));
    tokens.set(key, (tokens.get(key) ?? 0) + usageTotalTokens(record));
    const extra = record.cacheSemantics === 'additional';
    const day = composition.get(key) ?? EMPTY_COMPOSITION;
    composition.set(key, {
      input: day.input + record.inputTokens,
      output: day.output + record.outputTokens,
      cacheRead: day.cacheRead + (extra ? record.cachedInputTokens : 0),
      cacheWrite: day.cacheWrite + (extra ? record.cacheWriteTokens : 0),
    });
    let seen = conversations.get(key);
    if (!seen) conversations.set(key, seen = new Set());
    seen.add(record.conversationId);
  }
  return { tokens, composition, conversations };
}

/** The `days` days ending `endOffset` days before today, oldest first. */
export function daysBack(today: Date, days: number, endOffset = 0): Date[] {
  return Array.from({ length: days }, (_, index) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - endOffset - days + 1 + index));
}

export type HeatmapCell = { date: Date; tokens: number; tier: number; future: boolean };

/** Heatmap cells: weekday rows (Sunday first) × week columns ending this
 * week, tiers 0–5 by quintile of the busy days. */
export function heatmapCells(tokens: ReadonlyMap<string, number>, today: Date, weeks = HEATMAP_WEEKS): HeatmapCell[][] {
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const first = new Date(end.getFullYear(), end.getMonth(), end.getDate() - ((weeks - 1) * 7 + end.getDay()));
  const busy = [...tokens.values()].filter((value) => value > 0).sort((a, b) => a - b);
  const tierOf = (value: number) => {
    if (value <= 0 || !busy.length) return 0;
    const rank = busy.findIndex((item) => item >= value);
    return Math.min(5, 1 + Math.floor(((rank < 0 ? busy.length - 1 : rank) / busy.length) * 5));
  };
  return Array.from({ length: 7 }, (_, row) => Array.from({ length: weeks }, (_, col) => {
    const date = new Date(first.getFullYear(), first.getMonth(), first.getDate() + col * 7 + row);
    if (date > end) return { date, tokens: 0, tier: 0, future: true };
    const value = tokens.get(dayKey(date)) ?? 0;
    return { date, tokens: value, tier: tierOf(value), future: false };
  }));
}

export type PeriodUsage = {
  days: number;
  /** One entry per day, oldest first. */
  daily: { date: Date; composition: Composition; total: number }[];
  composition: Composition;
  total: number;
  /** Change against the period before, as a fraction; undefined when that one had none. */
  delta?: number;
  /** Tokens by weekday (Monday first) × two-hour block. */
  hours: number[][];
};

const compositionTotal = (value: Composition) => value.input + value.output + value.cacheRead + value.cacheWrite;

/** One period's daily composition and its weekday × hour grid (the desktop's `compositionRanges` and `hourRanges`). */
export function periodUsage(records: readonly UsageRecord[], daily: DailyUsage, today: Date, days: number): PeriodUsage {
  const dates = daysBack(today, days);
  const previousTotal = daysBack(today, days, days)
    .reduce((total, date) => total + compositionTotal(daily.composition.get(dayKey(date)) ?? EMPTY_COMPOSITION), 0);
  const composition = { ...EMPTY_COMPOSITION };
  const rows = dates.map((date) => {
    const day = daily.composition.get(dayKey(date)) ?? EMPTY_COMPOSITION;
    composition.input += day.input;
    composition.output += day.output;
    composition.cacheRead += day.cacheRead;
    composition.cacheWrite += day.cacheWrite;
    return { date, composition: day, total: compositionTotal(day) };
  });
  const total = compositionTotal(composition);
  const start = dates[0]?.getTime() ?? 0;
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
  const hours = Array.from({ length: 7 }, () => HOUR_BUCKETS.map(() => 0));
  for (const record of records) {
    if (record.updatedAt < start || record.updatedAt >= end) continue;
    const date = new Date(record.updatedAt);
    const row = hours[(date.getDay() + 6) % 7];
    const column = Math.floor(date.getHours() / 2);
    if (row) row[column] = (row[column] ?? 0) + usageTotalTokens(record);
  }
  return { days, daily: rows, composition, total, ...(previousTotal > 0 ? { delta: (total - previousTotal) / previousTotal } : {}), hours };
}

/** Days with usage among the last `days` (the overview's active days). */
export function activeDays(daily: DailyUsage, today: Date, days = 30): number {
  return daysBack(today, days).filter((date) => (daily.tokens.get(dayKey(date)) ?? 0) > 0).length;
}

/** Conversations with usage on each day of the month `monthOffset` months from today's, and in the whole month. */
export function monthConversations(daily: DailyUsage, today: Date, monthOffset: number): { month: Date; days: { date: Date; count: number }[]; total: number } {
  const month = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const all = new Set<string>();
  const days = Array.from({ length }, (_, index) => {
    const date = new Date(month.getFullYear(), month.getMonth(), index + 1);
    const seen = daily.conversations.get(dayKey(date));
    for (const id of seen ?? []) all.add(id);
    return { date, count: seen?.size ?? 0 };
  });
  return { month, days, total: all.size };
}

export type ShareItem = { id: string; tokens: number };

/** Tokens per agent and per model, largest first (the desktop's `usageRanking`). */
export function usageShares(records: readonly UsageRecord[]): { agents: ShareItem[]; models: ShareItem[] } {
  const agents = new Map<string, number>();
  const models = new Map<string, number>();
  for (const record of records) {
    const value = usageTotalTokens(record);
    if (value <= 0) continue;
    agents.set(record.provider, (agents.get(record.provider) ?? 0) + value);
    models.set(record.model, (models.get(record.model) ?? 0) + value);
  }
  const sorted = (totals: Map<string, number>) => [...totals].map(([id, tokens]) => ({ id, tokens })).sort((a, b) => b.tokens - a.tokens);
  return { agents: sorted(agents), models: sorted(models) };
}

/** When the oldest record kept was made; 0 without records. */
export function oldestUsage(records: readonly UsageRecord[]): number {
  return records.reduce((oldest, record) => (oldest === 0 || record.updatedAt < oldest ? record.updatedAt : oldest), 0);
}

export type AgentModelUsage = {
  provider: string;
  total: number;
  models: { model: string; tokens: number }[];
};

/** Tokens of the last `days` days grouped by agent and model, busiest first (the desktop's `modelUsageCompanies`). */
export function modelUsageByAgent(records: readonly UsageRecord[], today: Date, days = 30): AgentModelUsage[] {
  const firstDay = daysBack(today, days)[0];
  if (!firstDay) return [];
  const start = firstDay.getTime();
  const agents = new Map<string, Map<string, number>>();
  for (const record of records) {
    const value = usageTotalTokens(record);
    if (record.updatedAt < start || value <= 0) continue;
    let byModel = agents.get(record.provider);
    if (!byModel) agents.set(record.provider, byModel = new Map());
    byModel.set(record.model, (byModel.get(record.model) ?? 0) + value);
  }
  return [...agents]
    .map(([provider, byModel]) => {
      const models = [...byModel].map(([model, tokens]) => ({ model, tokens })).sort((a, b) => b.tokens - a.tokens);
      const total = models.reduce((sum, item) => sum + item.tokens, 0);
      return { provider, total, models };
    })
    .sort((a, b) => b.total - a.total);
}
