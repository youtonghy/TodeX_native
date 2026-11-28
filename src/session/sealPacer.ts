/**
 * Spaces out sealed requests, one per timer turn, across every link.
 *
 * Sealing a REST request runs a fresh key agreement and a signature in plain
 * JavaScript before its first await (about 11 ms each on the iOS simulator).
 * When three links open together their 18 requests were sealed back to back,
 * which kept the JS thread from timers, frames and touches for about 200 ms
 * of the start-up's longest block. A request goes at once when nothing is
 * waiting and either no seal held this turn or the last seal ended
 * `SEAL_GAP_MS` ago (the thread did something else meanwhile, typically wait
 * for a response: a chat's requests one after another are not delayed);
 * others wait for a timer turn of their own, in order.
 *
 * Only in the foreground: Android stops JS timers while the app is in the
 * background, so there requests are sealed at once, and leaving the
 * foreground releases whatever waits.
 */
const SEAL_GAP_MS = 4;

export class SealPacer {
  private waiting: (() => void)[] = [];
  private held = false;
  private lastSealAt = -Infinity;

  constructor(
    private readonly setTimeout: (callback: () => void, ms: number) => unknown,
    private readonly active: () => boolean,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** Runs `seal` now unless it would follow another seal back to back, else in a later turn. */
  run<T>(seal: () => Promise<T>): Promise<T> {
    if (!this.active()) return seal();
    if (!this.waiting.length && (!this.held || this.now() - this.lastSealAt >= SEAL_GAP_MS)) return this.sealNow(seal);
    return new Promise<void>((resolve) => { this.waiting.push(resolve); }).then(() => this.sealNow(seal));
  }

  /** Lets every waiting request go now (the app left the foreground). */
  flush(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const release of waiting) release();
  }

  /** Seals in this turn: its synchronous part runs now, and the pacer is held until a timer turn. */
  private sealNow<T>(seal: () => Promise<T>): Promise<T> {
    if (!this.held) this.hold();
    try {
      return seal();
    } finally {
      this.lastSealAt = this.now();
    }
  }

  private hold(): void {
    this.held = true;
    this.setTimeout(() => this.release(), 0);
  }

  private release(): void {
    const next = this.waiting.shift();
    if (!next) {
      this.held = false;
      return;
    }
    this.hold();
    next();
  }
}
