/**
 * Spaces out sealed requests, one per timer turn, across every link.
 *
 * Sealing a REST request runs a fresh key agreement and a signature in plain
 * JavaScript before its first await (about 11 ms each on the iOS simulator).
 * When three links open together their 18 requests were sealed back to back,
 * which kept the JS thread from timers, frames and touches for about 200 ms
 * of the start-up's longest block. A request sealed while none was sealed in
 * this turn goes at once; others wait for a turn of their own, in order.
 *
 * Only in the foreground: Android stops JS timers while the app is in the
 * background, so there requests are sealed at once, and leaving the
 * foreground releases whatever waits.
 */
export class SealPacer {
  private waiting: (() => void)[] = [];
  private held = false;

  constructor(
    private readonly setTimeout: (callback: () => void, ms: number) => unknown,
    private readonly active: () => boolean,
  ) {}

  /** Runs `seal` now when nothing was sealed in this turn, else in a later turn. */
  run<T>(seal: () => Promise<T>): Promise<T> {
    if (!this.active()) return seal();
    if (!this.held) {
      this.hold();
      return seal();
    }
    return new Promise<void>((resolve) => { this.waiting.push(resolve); }).then(seal);
  }

  /** Lets every waiting request go now (the app left the foreground). */
  flush(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const release of waiting) release();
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
