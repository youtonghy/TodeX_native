// Measures how long the JS thread is blocked, for performance work on a
// device. Off unless the bundle is built with EXPO_PUBLIC_PERF_PROBE=1 (Expo
// inlines it at build time, so a normal build carries no timer):
//
//   EXPO_PUBLIC_PERF_PROBE=1 pnpm android:release
//   adb logcat -s ReactNativeJS | grep '\[perf\]'
//
//   EXPO_PUBLIC_PERF_PROBE=1 pnpm ios:release
//   xcrun simctl spawn booted log stream --level info \
//     --predicate 'subsystem == "com.facebook.react.log"' | grep '\[perf\]'
//   (a device: Console.app with info messages shown, filtered on "[perf]")
//
// A timer asks to run every TICK ms; whatever delays it beyond that is time
// the JS thread spent on other work, which is also how long a touch waits
// for its press feedback. Each block over 50 ms is logged as it happens, with
// the seconds since the bundle started (`t=`), and every REPORT ms the longest
// block and how many passed 50 and 100 ms. Leaving and entering the
// foreground are logged on the same clock, and `perfTime` names the
// synchronous work suspected of blocking (`[perf] <label> <ms> ms t=…`), so
// a block lines up with what ran in it.

import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

const TICK = 20;
const REPORT = 5000;
/** Longer than any block: the timer did not run because the app was suspended. */
const SUSPENDED = 3000;
/** `perfTime` logs work at least this long. */
const NAMED = 5;

const at = (now: number) => `t=${(now / 1000).toFixed(2)}s`;

export function startJsBlockProbe(now: () => number = () => performance.now(), log: (line: string) => void = console.log): () => void {
  let last = now();
  let windowStart = last;
  let longest = 0;
  let over50 = 0;
  let over100 = 0;
  const timer = setInterval(() => {
    const time = now();
    const blocked = time - last - TICK;
    last = time;
    if (blocked > SUSPENDED) {
      // The window before it is reported on the next tick.
      log(`[perf] js paused ${Math.round(blocked)} ms ${at(time)}`);
      return;
    }
    if (blocked > longest) longest = blocked;
    if (blocked > 50) {
      over50 += 1;
      log(`[perf] js block ${Math.round(blocked)} ms ${at(time)}`);
    }
    if (blocked > 100) over100 += 1;
    if (time - windowStart >= REPORT) {
      log(`[perf] js longest block ${Math.round(longest)} ms, >50 ms: ${over50}, >100 ms: ${over100}`);
      windowStart = time;
      longest = 0;
      over50 = 0;
      over100 = 0;
    }
  }, TICK);
  return () => clearInterval(timer);
}

const PROBE = process.env.EXPO_PUBLIC_PERF_PROBE === '1';

/** With the probe on, logs how long something took (`[perf] <label> <ms> ms`); otherwise nothing. */
export function perfMark(label: string, since: number): void {
  if (!PROBE) return;
  const end = performance.now();
  console.log(`[perf] ${label} ${Math.round(end - since)} ms ${at(end)}`);
}

/** Whether this build carries the probe, for code that wraps something only to time it. */
export const PERF_PROBE = PROBE;

/** With the probe on, logs `[perf] <text>` on the probe's clock; otherwise nothing. */
export function perfNote(text: string): void {
  if (!PROBE) return;
  console.log(`[perf] ${text} ${at(performance.now())}`);
}

/** Runs `fn`; with the probe on, also logs its time when it took NAMED ms or more. */
export function perfTime<T>(label: string, fn: () => T): T {
  if (!PROBE) return fn();
  const since = performance.now();
  try {
    return fn();
  } finally {
    const end = performance.now();
    if (end - since >= NAMED) console.log(`[perf] ${label} ${Math.round(end - since)} ms ${at(end)}`);
  }
}

/**
 * With the probe on, notes a component's first `limit` commits
 * (`[perf] commit <label> <n>`), to line start-up renders up with the blocks.
 */
export function usePerfCommits(label: string, limit = 4): void {
  const commits = useRef(0);
  useEffect(() => {
    if (!PROBE || commits.current >= limit) return;
    commits.current += 1;
    perfNote(`commit ${label} ${commits.current}`);
  });
}

if (PROBE) {
  // Where the bundle's modules start evaluating (this module loads with the root layout).
  perfNote('bundle evaluating');
  startJsBlockProbe();
  AppState.addEventListener('change', (state) => console.log(`[perf] app ${state} ${at(performance.now())}`));
}
