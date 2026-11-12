/** Timer functions, injected so Jest can drive the polling. */
export type PollTimers = {
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const SYSTEM_TIMERS: PollTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/**
 * Polls an image endpoint (Computer Use's live frame) one request at a time:
 * the next request starts `interval` ms after the previous one answered, and
 * `errorInterval` ms after one failed, so a slow link never piles requests
 * up. The desktop's `ComputerLiveView` polls the same way (350 ms, 2 s after
 * an error). Returns the stop function.
 */
export function pollFrames<Frame>(options: {
  load: () => Promise<Frame>;
  onFrame: (frame: Frame) => void;
  onError?: (error: unknown) => void;
  interval?: number;
  errorInterval?: number;
  timers?: PollTimers;
}): () => void {
  const { load, onFrame, onError, interval = 350, errorInterval = 2_000, timers = SYSTEM_TIMERS } = options;
  let alive = true;
  let timer: unknown;
  const tick = async () => {
    let delay = interval;
    try {
      const frame = await load();
      if (alive) onFrame(frame);
    } catch (error) {
      delay = errorInterval;
      if (alive) onError?.(error);
    }
    if (alive) timer = timers.setTimeout(() => { void tick(); }, delay);
  };
  void tick();
  return () => {
    alive = false;
    if (timer !== undefined) timers.clearTimeout(timer);
  };
}
