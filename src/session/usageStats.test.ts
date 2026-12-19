import type { UsageRecord } from '@todex/protocol/mobileParity';
import {
  activeDays, allUsageRecords, cacheHitRate, dailyUsage, dayKey, filterUsage, heatmapCells, modelUsageByAgent,
  monthConversations, oldestUsage, periodUsage, usageFilterOptions, usageLeader, usageShares, usageTotals,
} from './usageStats';

const at = (month: number, day: number, hour = 12) => new Date(2026, month, day, hour).getTime();
const record = (id: string, fields: Partial<UsageRecord> & { updatedAt: number }): UsageRecord => ({
  id, conversationId: 'c1', provider: 'claude-code', model: 'opus', inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, ...fields,
});

const today = new Date(2026, 10, 18, 15);
const records = [
  record('a', { updatedAt: at(10, 18, 9), cacheSemantics: 'additional', cachedInputTokens: 50, cacheWriteTokens: 10 }),
  record('b', { updatedAt: at(10, 17, 23), conversationId: 'c2', model: 'sonnet', cacheSemantics: 'included', cachedInputTokens: 40 }),
  record('c', { updatedAt: at(10, 1), provider: 'codex', model: 'gpt-5' }),
  record('d', { updatedAt: at(9, 10), provider: 'codex', model: 'gpt-5' }),
];

test('merges backends, leaving out excluded conversations, and filters by agent and model', () => {
  const all = allUsageRecords({ b1: records, b2: [record('p', { updatedAt: at(10, 18), conversationId: 'private' })] }, (_b, id) => id !== 'private');
  expect(all).toHaveLength(4);
  expect(usageFilterOptions(all, 'all')).toEqual({ providers: ['claude-code', 'codex'], models: ['gpt-5', 'opus', 'sonnet'] });
  expect(usageFilterOptions(all, 'claude-code').models).toEqual(['opus', 'sonnet']);
  expect(filterUsage(all, { provider: 'codex', model: 'all' }).map((item) => item.id)).toEqual(['c', 'd']);
  expect(filterUsage(all, { provider: 'all', model: 'sonnet' }).map((item) => item.id)).toEqual(['b']);
  expect(oldestUsage(all)).toBe(at(9, 10));
});

test('totals, cache hit rate over known semantics and the leader', () => {
  const totals = usageTotals(records);
  // `a` adds its additional cache: 100 + 10 + 50 + 10.
  expect(totals.totalTokens).toBe(170 + 110 * 3);
  expect(totals.cachedInputTokens).toBe(90);
  // (50 + 40) read over (100 + 50 + 10) + 100 input.
  expect(cacheHitRate(records)).toBe(Math.round((90 / 260) * 100));
  expect(cacheHitRate([records[2] as UsageRecord])).toBeNull();
  expect(usageLeader(records, 'provider')).toEqual({ id: 'claude-code', tokens: 280 });
  expect(usageLeader([], 'model')).toEqual({ id: '', tokens: 0 });
  expect(usageShares(records).models.map((item) => item.id)).toEqual(['gpt-5', 'opus', 'sonnet']);
});

test('daily usage feeds the heatmap, periods, active days and months', () => {
  const daily = dailyUsage(records);
  expect(daily.tokens.get(dayKey(new Date(at(10, 18))))).toBe(170);
  expect(daily.composition.get(dayKey(new Date(at(10, 17))))).toEqual({ input: 100, output: 10, cacheRead: 0, cacheWrite: 0 });

  const cells = heatmapCells(daily.tokens, today, 38);
  expect(cells).toHaveLength(7);
  expect(cells[0]).toHaveLength(38);
  // 18 Nov 2026 is a Wednesday (row 3) in the last column; later days are blank.
  const last = cells[3]?.[37];
  expect(last?.tokens).toBe(170);
  expect(last?.tier).toBe(4);
  expect(cells[4]?.[37]?.future).toBe(true);

  const week = periodUsage(records, daily, today, 7);
  expect(week.daily).toHaveLength(7);
  expect(week.total).toBe(280);
  expect(week.delta).toBeUndefined();
  // Wednesday 9:00 → row 2, column 4; Tuesday 23:00 → row 1, column 11.
  expect(week.hours[2]?.[4]).toBe(170);
  expect(week.hours[1]?.[11]).toBe(110);
  const month = periodUsage(records, daily, today, 30);
  expect(month.total).toBe(390);
  expect(month.delta).toBeCloseTo((390 - 110) / 110);

  expect(activeDays(daily, today)).toBe(3);
  const november = monthConversations(daily, today, 0);
  expect(november.days).toHaveLength(30);
  expect(november.total).toBe(2);
  expect(november.days[16]?.count).toBe(1);
  expect(monthConversations(daily, today, -1).days[9]?.count).toBe(1);
});

test('groups last 30 days usage by agent and model, excluding older and empty records', () => {
  const empty = record('e', { updatedAt: at(10, 18), provider: 'pi', model: 'empty', inputTokens: 0, outputTokens: 0 });
  const breakdown = modelUsageByAgent([...records, empty], today, 30);
  // 30 days ending 18 Nov starts 20 Oct; `d` (10 Oct) and `e` (0 tokens) are excluded.
  expect(breakdown).toEqual([
    {
      provider: 'claude-code',
      total: 280,
      models: [
        { model: 'opus', tokens: 170 },
        { model: 'sonnet', tokens: 110 },
      ],
    },
    {
      provider: 'codex',
      total: 110,
      models: [{ model: 'gpt-5', tokens: 110 }],
    },
  ]);
  expect(modelUsageByAgent(records, today, 0)).toEqual([]);
});
