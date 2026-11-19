import { contextSegments, contextShare, contextWindowOf } from './contextUsage';

const usage = { usedTokens: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0 };

test('cache counted beside input splits the window into four buckets', () => {
  const segments = contextSegments({ ...usage, usedTokens: 100, inputTokens: 10, outputTokens: 20, cachedInputTokens: 60, cacheWriteTokens: 10 });
  expect(segments).toEqual([
    { label: 'usage.cacheReadLabel', tokens: 60 },
    { label: 'usage.cacheWriteLabel', tokens: 10 },
    { label: 'usage.inputLabel', tokens: 10 },
    { label: 'usage.outputLabel', tokens: 20 },
  ]);
});

test('cache folded into input is taken out of it', () => {
  const segments = contextSegments({ ...usage, usedTokens: 100, inputTokens: 80, outputTokens: 20, cachedInputTokens: 50 });
  expect(segments.find((segment) => segment.label === 'usage.inputLabel')?.tokens).toBe(30);
});

test('counters that do not add up are listed without a share', () => {
  const segments = contextSegments({ ...usage, usedTokens: 500, inputTokens: 80, outputTokens: 20 });
  expect(segments[0]).toEqual({ label: 'usage.quotaContextUsed', tokens: 500 });
  expect(segments.slice(1).every((segment) => segment.listed)).toBe(true);
});

test('the window comes from the agent, else the model, and the share is clamped', () => {
  const models = [{ id: 'openai/gpt-5', contextWindow: 400_000 }];
  expect(contextWindowOf({ ...usage, contextWindow: 200_000, updatedAt: 0 }, models, 'gpt-5')).toBe(200_000);
  expect(contextWindowOf(null, models, 'gpt-5')).toBe(400_000);
  expect(contextWindowOf(null, models, undefined)).toBeUndefined();
  expect(contextShare(50, undefined)).toBeNull();
  expect(contextShare(500, 400)).toBe(1);
});
