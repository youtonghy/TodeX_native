import type { UsageRecord } from '@todex/protocol/mobileParity';
import { ACTIVITY_WEEKS, activityTier, taskActivity } from './taskActivity';

const record = (id: string, conversationId: string, at: Date, turnId?: string): UsageRecord => ({
  id, conversationId, provider: 'codex', model: 'm', inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0,
  updatedAt: at.getTime(), ...(turnId ? { turnId } : {}),
});

test('tiers', () => {
  expect([0, 1, 2, 3, 4, 6, 7, 10, 11].map(activityTier)).toEqual([0, 1, 2, 2, 3, 3, 4, 4, 5]);
});

test('turns of the linked conversations per day, once per turn, over 38 weeks ending this week', () => {
  // Wednesday, 2 December 2026.
  const now = new Date(2026, 11, 2, 15);
  const grid = taskActivity(['c1', 'c2'], [
    record('r1', 'c1', new Date(2026, 11, 2, 9), 't1'),
    // A second record of the same turn, later: counted once, on its first day.
    record('r2', 'c1', new Date(2026, 11, 3, 9), 't1'),
    record('r3', 'c2', new Date(2026, 11, 1, 9)),
    record('r4', 'other', new Date(2026, 11, 1, 9)),
    record('old', 'c1', new Date(2025, 0, 1)),
  ], now);
  expect(grid.rows).toHaveLength(7);
  expect(grid.rows[0]).toHaveLength(ACTIVITY_WEEKS);
  expect(grid.total).toBe(2);
  const last = ACTIVITY_WEEKS - 1;
  expect(grid.rows[0][last]).toMatchObject({ date: '2026-11-30', count: 0 });
  expect(grid.rows[1][last]).toMatchObject({ date: '2026-12-01', count: 1, tier: 1 });
  expect(grid.rows[2][last]).toMatchObject({ date: '2026-12-02', count: 1, future: false });
  expect(grid.rows[3][last]).toMatchObject({ date: '2026-12-03', count: 0, future: true });
  expect(grid.start).toBe(grid.rows[0][0].date);
  expect(grid.start).toBe('2026-03-16');
});
