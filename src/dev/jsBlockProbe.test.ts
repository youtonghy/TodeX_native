import { startJsBlockProbe } from './jsBlockProbe';

test('logs a long block as it happens, and a suspension as a pause rather than a block', () => {
  jest.useFakeTimers();
  let clock = 0;
  const lines: string[] = [];
  const stop = startJsBlockProbe(() => clock, (line) => lines.push(line));
  const tick = (ms: number) => {
    clock += ms;
    jest.advanceTimersByTime(20);
  };
  tick(20);
  tick(20 + 80);
  expect(lines).toEqual(['[perf] js block 80 ms t=0.12s']);
  tick(20 + 40_000);
  expect(lines[1]).toBe('[perf] js paused 40000 ms t=40.14s');
  tick(20);
  expect(lines[2]).toBe('[perf] js longest block 80 ms, >50 ms: 1, >100 ms: 0');
  for (let i = 0; i < 250; i += 1) tick(20);
  expect(lines[3]).toBe('[perf] js longest block 0 ms, >50 ms: 0, >100 ms: 0');
  stop();
  jest.useRealTimers();
});
