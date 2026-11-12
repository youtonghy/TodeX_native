import { pollFrames, type PollTimers } from './framePoller';

function fakeTimers() {
  const pending: { callback: () => void; ms: number; id: number }[] = [];
  let next = 0;
  const timers: PollTimers = {
    setTimeout: (callback, ms) => { next += 1; pending.push({ callback, ms, id: next }); return next; },
    clearTimeout: (handle) => { const index = pending.findIndex((item) => item.id === handle); if (index >= 0) pending.splice(index, 1); },
  };
  const flush = async () => { for (let index = 0; index < 10; index += 1) await Promise.resolve(); };
  return { timers, pending, flush, fire: async () => { const item = pending.shift(); item?.callback(); await flush(); return item?.ms; } };
}

test('polls one request at a time, backing off after a failure, until stopped', async () => {
  const { timers, pending, flush, fire } = fakeTimers();
  const frames: string[] = [];
  const errors: unknown[] = [];
  const answers: (() => Promise<string>)[] = [async () => 'a', async () => { throw new Error('404'); }, async () => 'c'];
  let calls = 0;
  const stop = pollFrames({
    load: () => { const answer = answers[calls] ?? (async () => 'z'); calls += 1; return answer(); },
    onFrame: (frame) => frames.push(frame),
    onError: (error) => errors.push(error),
    timers,
  });
  await flush();
  expect(frames).toEqual(['a']);
  expect(pending.map((item) => item.ms)).toEqual([350]);
  await fire();
  expect(errors).toHaveLength(1);
  expect(pending.map((item) => item.ms)).toEqual([2000]);
  await fire();
  expect(frames).toEqual(['a', 'c']);
  stop();
  expect(pending).toEqual([]);
  expect(calls).toBe(3);
});
