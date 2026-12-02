import type { UsageRecord } from '@todex/protocol/mobileParity';
import { addDays, isoDay } from './planCalendar';

/** Weeks the heatmap covers, the last one holding today (the desktop's `WEEKS`). */
export const ACTIVITY_WEEKS = 38;

/** Activity tier 0–5 from a day's turn count (the desktop's `tierFor`). */
export function activityTier(count: number): number {
  if (count === 0) return 0;
  if (count === 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  if (count <= 10) return 4;
  return 5;
}

export type ActivityCell = {
  /** `YYYY-MM-DD`. */
  date: string;
  count: number;
  tier: number;
  /** After today: drawn empty. */
  future: boolean;
};

export type TaskActivityGrid = {
  /** Seven rows (Monday first), `ACTIVITY_WEEKS` columns each. */
  rows: ActivityCell[][];
  total: number;
  /** `YYYY-MM-DD` of the first cell. */
  start: string;
};

/**
 * A task's activity heatmap, ported from the desktop's BoardUI
 * `task-activity.tsx`: one cell per day over the last 38 weeks, counting the
 * agent turns run in the given conversations (the task's and its subtasks'),
 * once per turn id at its earliest sighting. The desktop also counts turns
 * from the history it has loaded; the phone keeps no such timeline across
 * conversations, so turns come from the usage records this device stored
 * (`UsageLog`: conversations opened here; a turn that reported no usage is
 * not seen).
 */
export function taskActivity(conversationIds: readonly string[], records: readonly UsageRecord[], now: Date = new Date()): TaskActivityGrid {
  const ids = new Set(conversationIds);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekday = (today.getDay() + 6) % 7;
  const first = addDays(today, -weekday - (ACTIVITY_WEEKS - 1) * 7);
  const turns = new Map<string, number>();
  for (const record of records) {
    if (!record.conversationId || !ids.has(record.conversationId)) continue;
    const key = record.turnId || record.id;
    const seen = turns.get(key);
    if (seen === undefined || record.updatedAt < seen) turns.set(key, record.updatedAt);
  }
  const counts = new Map<string, number>();
  let total = 0;
  const firstDay = isoDay(first);
  const todayDay = isoDay(today);
  for (const at of turns.values()) {
    const day = isoDay(new Date(at));
    if (day < firstDay || day > todayDay) continue;
    counts.set(day, (counts.get(day) ?? 0) + 1);
    total += 1;
  }
  const rows = Array.from({ length: 7 }, (_, row) => Array.from({ length: ACTIVITY_WEEKS }, (_, column): ActivityCell => {
    const date = isoDay(addDays(first, column * 7 + row));
    const future = date > todayDay;
    const count = future ? 0 : counts.get(date) ?? 0;
    return { date, count, tier: activityTier(count), future };
  }));
  return { rows, total, start: firstDay };
}
