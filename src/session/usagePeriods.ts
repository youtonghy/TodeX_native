import { usageTotalTokens } from '@todex/protocol/conversationRuntime';
import type { UsageRecord } from '@todex/protocol/mobileParity';

export type UsageDayTotal = { start: number; tokens: number };
export type UsageModelTotal = { model: string; tokens: number; turns: number };
export type UsagePeriodTotals = { total: number; days: UsageDayTotal[]; models: UsageModelTotal[] };

/** Midnight (local) of the day `at` falls on. */
export function startOfDay(at: number): number {
  const date = new Date(at);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

/**
 * Tokens of the last \`days\` local days (today included), per day and per
 * model, from the usage recorded on this device (\`usageLog\`): the home
 * page's usage card. Records of conversations not listed (private, archived)
 * stay out when \`include\` says so.
 */
export function usagePeriod(
  usage: Readonly<Record<string, readonly UsageRecord[]>>,
  now: number,
  days: number,
  include: (backendId: string, conversationId: string) => boolean = () => true,
): UsagePeriodTotals {
  const today = startOfDay(now);
  const starts = Array.from({ length: days }, (_, index) => {
    const date = new Date(today);
    date.setDate(date.getDate() - (days - 1 - index));
    return date.getTime();
  });
  const first = starts[0] ?? today;
  const perDay = new Map<number, number>(starts.map((start) => [start, 0]));
  const perModel = new Map<string, { tokens: number; turns: Set<string> }>();
  let total = 0;
  for (const [backendId, records] of Object.entries(usage)) {
    for (const record of records) {
      if (record.updatedAt < first || record.updatedAt > now + 60_000) continue;
      if (!include(backendId, record.conversationId)) continue;
      const tokens = usageTotalTokens(record);
      const day = startOfDay(record.updatedAt);
      perDay.set(day, (perDay.get(day) ?? 0) + tokens);
      const model = record.model || record.provider || '?';
      const row = perModel.get(model) ?? { tokens: 0, turns: new Set<string>() };
      row.tokens += tokens;
      row.turns.add(`${backendId}:${record.turnId ?? record.id}`);
      perModel.set(model, row);
      total += tokens;
    }
  }
  return {
    total,
    days: starts.map((start) => ({ start, tokens: perDay.get(start) ?? 0 })),
    models: [...perModel.entries()]
      .map(([model, row]) => ({ model, tokens: row.tokens, turns: row.turns.size }))
      .filter((row) => row.tokens > 0)
      .sort((a, b) => b.tokens - a.tokens),
  };
}
