import { usageTotalTokens } from '@todex/protocol/conversationRuntime';
import type { UsageRecord } from '@todex/protocol/mobileParity';

/** Midnight (local) of the day `at` falls on. */
export function startOfDay(at: number): number {
  const date = new Date(at);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export type UsageShare = { id: string; tokens: number };
export type UsageDayTotals = {
  /** Midnight (local) of the day. */
  start: number;
  total: number;
  /** Tokens per hour of the day, 0 to 23. */
  hours: number[];
  /** Tokens per agent (provider id) and per model, largest first. */
  agents: UsageShare[];
  models: UsageShare[];
};

/** A record without a model counts under this id (the desktop's "unknown"). */
export const UNKNOWN_MODEL = 'unknown';

/**
 * Tokens of one local day, `dayOffset` days from today (0 or negative): per
 * hour, and split by agent and by model. The home page's hourly chart and
 * token shares (the desktop's `hourly` and `shares` in `HomePanel`), from the
 * usage recorded on this device.
 */
export function usageDay(
  usage: Readonly<Record<string, readonly UsageRecord[]>>,
  now: number,
  dayOffset = 0,
  include: (backendId: string, conversationId: string) => boolean = () => true,
): UsageDayTotals {
  const from = new Date(startOfDay(now));
  from.setDate(from.getDate() + dayOffset);
  const start = from.getTime();
  const to = new Date(start);
  to.setDate(to.getDate() + 1);
  const end = to.getTime();
  const hours = Array.from({ length: 24 }, () => 0);
  const agents = new Map<string, number>();
  const models = new Map<string, number>();
  let total = 0;
  for (const [backendId, records] of Object.entries(usage)) {
    for (const record of records) {
      if (record.updatedAt < start || record.updatedAt >= end) continue;
      if (!include(backendId, record.conversationId)) continue;
      const tokens = usageTotalTokens(record);
      const hour = new Date(record.updatedAt).getHours();
      hours[hour] = (hours[hour] ?? 0) + tokens;
      agents.set(record.provider, (agents.get(record.provider) ?? 0) + tokens);
      const model = record.model || UNKNOWN_MODEL;
      models.set(model, (models.get(model) ?? 0) + tokens);
      total += tokens;
    }
  }
  const shares = (totals: Map<string, number>) => [...totals]
    .map(([id, tokens]) => ({ id, tokens }))
    .filter((share) => share.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens);
  return { start, total, hours, agents: shares(agents), models: shares(models) };
}
