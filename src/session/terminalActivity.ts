import { parseOsc133, parseOsc7, parseTerminalNotification } from '@todex/protocol/terminalText';
import { createStore, type Store } from './store';

/**
 * What a terminal tab shows about its terminal besides the output, ported
 * from the desktop's `session/terminalActivity.ts`; the OSC handling follows
 * its `XtermTerminal` and `WorkbenchPanel`'s terminal handlers. The xterm
 * page hands each OSC 7, 9, 52, 133 and 777 sequence over as it is; parsing
 * uses `@todex/protocol/terminalText`. The title (OSC 0 / 2) stays in
 * `Terminals`' state.
 */
export type TerminalActivity = {
  /** Output arrived in the last moments. */
  printing: boolean;
  /** A command finished, a program sent a notice, or the bell rang, while the tab was out of sight. */
  attention: boolean;
  /** Shell integration (OSC 133) says a command is running (not at the prompt). */
  commandRunning: boolean;
  /** Shell integration marks were seen, so `commandRunning` can be trusted. */
  integrated: boolean;
  /** Working directory the shell reported (OSC 7), '' until it does. */
  cwd: string;
  /** OSC 9;4 progress: state 1 value, 2 error, 3 indeterminate, 4 paused (0, none, is null). */
  progress: TerminalProgress | null;
};

export type TerminalProgress = { state: 1 | 2 | 3 | 4; value: number };

/** What the user is told about (the desktop's toasts and notifications). */
export type TerminalNotice =
  /** A command that ran at least `COMMAND_NOTIFY_MS` finished out of sight. */
  | { kind: 'commandFinished'; exitCode: number | null; durationMs: number }
  /** OSC 9 / OSC 777 from a program, at most one per `PROGRAM_NOTIFY_INTERVAL_MS`. */
  | { kind: 'notification'; title: string; body: string }
  /** OSC 52: a program put text on the clipboard (only the terminal on screen may). */
  | { kind: 'clipboard'; text: string };

export const IDLE_ACTIVITY: TerminalActivity = { printing: false, attention: false, commandRunning: false, integrated: false, cwd: '', progress: null };

/** A terminal shows its "printing" dot this long after output (the desktop's `PRINTING_MS`). */
export const PRINTING_MS = 1500;
/** Commands this long that finish out of sight are announced (`COMMAND_NOTIFY_MS`). */
export const COMMAND_NOTIFY_MS = 10_000;
/** At most one program notification per terminal in this window (`PROGRAM_NOTIFY_INTERVAL_MS`). */
export const PROGRAM_NOTIFY_INTERVAL_MS = 5000;
/** OSC 52 clipboard writes longer than this are ignored (`OSC52_MAX_CHARS`). */
export const OSC52_MAX_CHARS = 100_000;

/**
 * OSC 9;4 progress (`4;state[;value]`, ConEmu's, which xterm's progress
 * addon reads on the desktop): state 0 clears it, 1–4 set it, value 0–100.
 * Returns null for a clear, undefined for anything else.
 */
export function parseOscProgress(data: string): TerminalProgress | null | undefined {
  const match = /^4;([0-4])(?:;(\d{1,3})?)?$/.exec(data);
  if (!match) return undefined;
  const state = Number(match[1]);
  if (state === 0) return null;
  const value = Math.min(100, Number(match[2] ?? 0));
  return state === 1 || state === 2 || state === 3 || state === 4 ? { state, value } : undefined;
}

/**
 * OSC 52 `<selections>;<base64>`: the text a program puts on the clipboard.
 * A query (`?`, reading the clipboard) and undecodable data give null:
 * programs may set the clipboard but never read it, as on the desktop.
 */
export function decodeOsc52(data: string): string | null {
  const separator = data.indexOf(';');
  if (separator < 0) return null;
  const payload = data.slice(separator + 1).replace(/\s+/g, '');
  if (!payload || payload === '?' || !/^[A-Za-z0-9+/]*={0,2}$/.test(payload)) return null;
  // Before decoding: at most 4 UTF-8 bytes per character, 4 base64 characters per 3 bytes.
  if (payload.length > Math.ceil((OSC52_MAX_CHARS * 4) / 3) * 4) return null;
  let text: string;
  try {
    const binary = atob(payload);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
  return text && text.length <= OSC52_MAX_CHARS ? text : null;
}

type TimerHandle = ReturnType<typeof setTimeout>;
type Timers = { set: (run: () => void, ms: number) => TimerHandle; clear: (handle: TimerHandle) => void };

const DEFAULT_TIMERS: Timers = { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle) };

/**
 * Every terminal's activity, keyed like `Terminals.states` (`terminalKey`).
 * `visible`: the terminal's tab is on screen. `replay`: the sequence came
 * from kept output written again (attaching, or a reset), so it updates the
 * state without telling the user anything.
 */
export class TerminalActivities {
  readonly state: Store<Record<string, TerminalActivity>> = createStore<Record<string, TerminalActivity>>({});
  private readonly printingTimers = new Map<string, TimerHandle>();
  private readonly lastOutput = new Map<string, number>();
  private readonly commandStarted = new Map<string, number>();
  private readonly lastProgramNotice = new Map<string, number>();

  constructor(private readonly timers: Timers = DEFAULT_TIMERS, private readonly now: () => number = Date.now) {}

  get(key: string): TerminalActivity {
    return this.state.get()[key] ?? IDLE_ACTIVITY;
  }

  /**
   * Output arrived: the printing dot shows until `PRINTING_MS` after the last
   * of it. A burst keeps one timer, which looks again when it fires.
   */
  output(key: string): void {
    this.lastOutput.set(key, this.now());
    this.patch(key, { printing: true });
    if (!this.printingTimers.has(key)) this.schedulePrintingEnd(key, PRINTING_MS);
  }

  private schedulePrintingEnd(key: string, ms: number): void {
    this.printingTimers.set(key, this.timers.set(() => {
      this.printingTimers.delete(key);
      const quiet = this.now() - (this.lastOutput.get(key) ?? 0);
      if (quiet < PRINTING_MS) this.schedulePrintingEnd(key, PRINTING_MS - quiet);
      else this.patch(key, { printing: false });
    }, ms));
  }

  /** The tab is on screen: what needed attention has been seen. */
  seen(key: string): void {
    this.patch(key, { attention: false });
  }

  bell(key: string, visible: boolean): void {
    if (!visible) this.patch(key, { attention: true });
  }

  /** One OSC sequence from the terminal page; returns what to tell the user, if anything. */
  osc(key: string, ident: number, data: string, { visible, replay }: { visible: boolean; replay: boolean }): TerminalNotice | null {
    if (ident === 7) {
      const cwd = parseOsc7(data);
      if (cwd) this.patch(key, { cwd });
      return null;
    }
    if (ident === 133) return this.mark(key, data, visible, replay);
    if (ident === 9) {
      const progress = parseOscProgress(data);
      if (progress !== undefined) {
        this.patch(key, { progress });
        return null;
      }
    }
    if (ident === 9 || ident === 777) {
      const notification = parseTerminalNotification(ident, data);
      if (!notification || replay) return null;
      const now = this.now();
      if (now - (this.lastProgramNotice.get(key) ?? Number.NEGATIVE_INFINITY) < PROGRAM_NOTIFY_INTERVAL_MS) return null;
      this.lastProgramNotice.set(key, now);
      if (!visible) this.patch(key, { attention: true });
      return { kind: 'notification', title: notification.title, body: notification.body };
    }
    if (ident === 52) {
      // Any output (a cat'ed file, a remote host) can send it: only the terminal on screen, and the user is told.
      if (replay || !visible) return null;
      const text = decodeOsc52(data);
      return text ? { kind: 'clipboard', text } : null;
    }
    return null;
  }

  /** Drops a closed terminal's activity. */
  forget(key: string): void {
    const timer = this.printingTimers.get(key);
    if (timer !== undefined) this.timers.clear(timer);
    this.printingTimers.delete(key);
    this.lastOutput.delete(key);
    this.commandStarted.delete(key);
    this.lastProgramNotice.delete(key);
    if (key in this.state.get()) this.state.set(({ [key]: _removed, ...rest }) => rest);
  }

  private mark(key: string, data: string, visible: boolean, replay: boolean): TerminalNotice | null {
    const mark = parseOsc133(data);
    if (!mark) return null;
    if (mark.kind === 'prompt') {
      this.patch(key, { commandRunning: false, integrated: true });
      return null;
    }
    if (mark.kind === 'command') {
      this.commandStarted.set(key, this.now());
      this.patch(key, { commandRunning: true, integrated: true });
      return null;
    }
    if (mark.kind !== 'finished') return null;
    const started = this.commandStarted.get(key);
    this.commandStarted.delete(key);
    this.patch(key, { commandRunning: false, integrated: true });
    if (started === undefined || replay || visible) return null;
    this.patch(key, { attention: true });
    const durationMs = this.now() - started;
    return durationMs >= COMMAND_NOTIFY_MS ? { kind: 'commandFinished', exitCode: mark.exitCode, durationMs } : null;
  }

  private patch(key: string, patch: Partial<TerminalActivity>): void {
    const current = this.get(key);
    if ((Object.keys(patch) as (keyof TerminalActivity)[]).every((field) => sameValue(current[field], patch[field]))) return;
    this.state.set((all) => ({ ...all, [key]: { ...(all[key] ?? IDLE_ACTIVITY), ...patch } }));
  }
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

export const terminalActivities = new TerminalActivities();
