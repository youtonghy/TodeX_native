import type { UsageRecord } from '@todex/protocol/mobileParity';
import { usagePeriod } from './usagePeriods';

const at = (day: number, hour = 12) => new Date(2026, 10, day, hour).getTime();
const record = (id: string, conversationId: string, model: string, updatedAt: number, inputTokens: number, outputTokens: number): UsageRecord => ({
  id, conversationId, provider: 'claude-code', model, inputTokens, outputTokens, cachedInputTokens: 0, cacheWriteTokens: 0, updatedAt, turnId: id,
});

test('sums the last days per day and per model, today included, older and excluded records left out', () => {
  const usage = {
    b1: [
      record('r1', 'c1', 'opus', at(17, 9), 100, 50),
      record('r2', 'c1', 'opus', at(15), 10, 10),
      record('r3', 'c2', 'sonnet', at(17, 10), 30, 0),
      record('r4', 'c3', 'opus', at(1), 999, 0),
      record('r5', 'private', 'opus', at(17, 11), 500, 0),
    ],
  };
  const week = usagePeriod(usage, at(17, 18), 7, (_backend, conversationId) => conversationId !== 'private');
  expect(week.total).toBe(200);
  expect(week.days).toHaveLength(7);
  expect(week.days[6]).toEqual({ start: new Date(2026, 10, 17).getTime(), tokens: 180 });
  expect(week.days[4].tokens).toBe(20);
  expect(week.models).toEqual([{ model: 'opus', tokens: 170, turns: 2 }, { model: 'sonnet', tokens: 30, turns: 1 }]);
  expect(usagePeriod(usage, at(17, 18), 30).total).toBe(1699);
});
