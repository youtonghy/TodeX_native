// Measures how long the JS thread is blocked, for performance work on a
// device. Off unless the bundle is built with EXPO_PUBLIC_PERF_PROBE=1 (Expo
// inlines it at build time, so a normal build carries no timer):
//
//   EXPO_PUBLIC_PERF_PROBE=1 pnpm android:release
//   adb logcat -s ReactNativeJS | grep '\[perf\]'
//
// A timer asks to run every TICK ms; whatever delays it beyond that is time
// the JS thread spent on other work, which is also how long a touch waits
// for its press feedback. Every REPORT ms it logs the longest block and how
// many blocks passed 50 and 100 ms.

const TICK = 20;
const REPORT = 5000;

export function startJsBlockProbe(now: () => number = () => performance.now()): () => void {
  let last = now();
  let windowStart = last;
  let longest = 0;
  let over50 = 0;
  let over100 = 0;
  const timer = setInterval(() => {
    const at = now();
    const blocked = at - last - TICK;
    last = at;
    if (blocked > longest) longest = blocked;
    if (blocked > 50) over50 += 1;
    if (blocked > 100) over100 += 1;
    if (at - windowStart >= REPORT) {
      console.log(`[perf] js longest block ${Math.round(longest)} ms, >50 ms: ${over50}, >100 ms: ${over100}`);
      windowStart = at;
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
  if (PROBE) console.log(`[perf] ${label} ${Math.round(performance.now() - since)} ms`);
}

if (PROBE) startJsBlockProbe();
