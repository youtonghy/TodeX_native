import { maskSshExecOutput, type SshExecRun } from '@todex/protocol/ssh';
import type { SubagentRun } from '@todex/protocol/v2';
import type { MessageKey } from '../../i18n';

// Formatting for the workbench panes, kept free of UI imports so Jest can run it.

/** With Ctrl held, a letter (or one of `@[\]^_`) becomes its control character. */
export function withControl(data: string): string {
  if (data.length !== 1) return data;
  const code = data.toUpperCase().charCodeAt(0);
  return code >= 64 && code <= 95 ? String.fromCharCode(code & 31) : data;
}

const CSI_CURSOR_KEY = /^\x1b\[([ABCDHF])$/;

/** With Alt/Meta held, a single key gets an ESC prefix and cursor/Home/End keys get the xterm `;3` modifier. */
export function withAlt(data: string): string {
  const csi = CSI_CURSOR_KEY.exec(data);
  if (csi) return `\x1b[1;3${csi[1]}`;
  if (data.length === 1 && data !== '\x1b') return `\x1b${data}`;
  return data;
}

/** Applies held Ctrl / Alt sticky modifiers to terminal input or a keybar key. */
export function applyTerminalModifiers(data: string, mods: { ctrl: boolean; alt: boolean }): string {
  if (!mods.ctrl && !mods.alt) return data;
  const csi = CSI_CURSOR_KEY.exec(data);
  if (csi) {
    const param = mods.ctrl && mods.alt ? 7 : mods.ctrl ? 5 : 3;
    return `\x1b[1;${param}${csi[1]}`;
  }
  const controlled = mods.ctrl ? withControl(data) : data;
  return mods.alt ? withAlt(controlled) : controlled;
}

const HEX_BYTE = /^[0-9a-fA-F]{2}$/;

/** Parses `\r`, `\n`, `\t`, `\e`, `\\`, and `\xHH` escape sequences in a single pass; unknown escapes remain literal. */
export function parseKeybarEscapes(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\\' || i === raw.length - 1) {
      out += ch;
      continue;
    }
    const next = raw[i + 1];
    if (next === 'r') {
      out += '\r';
      i += 1;
    } else if (next === 'n') {
      out += '\n';
      i += 1;
    } else if (next === 't') {
      out += '\t';
      i += 1;
    } else if (next === 'e') {
      out += '\x1b';
      i += 1;
    } else if (next === '\\') {
      out += '\\';
      i += 1;
    } else if (next === 'x') {
      const hex = raw.slice(i + 2, i + 4);
      if (HEX_BYTE.test(hex)) {
        out += String.fromCharCode(Number.parseInt(hex, 16));
        i += 3;
      } else {
        out += ch;
      }
    } else {
      out += ch;
    }
  }
  return out;
}

export function formatMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

/** Usage values above zero (zero means "not reported"), labelled like the desktop's usage chips. */
export function usageStats(usage: SubagentRun['usage'], t: (key: MessageKey) => string): { key: string; label: string; text: string }[] {
  return Object.entries(usage ?? {})
    .filter(([, value]) => typeof value === 'number' && value > 0)
    .map(([key, value]) => {
      const k = key.toLowerCase();
      if (/tool/.test(k)) return { key, label: t('aside.subagentUsageTools'), text: value.toLocaleString() };
      if (/duration|elapsed|_ms$/.test(k)) return { key, label: t('aside.subagentDuration'), text: formatMs(value) };
      if (/^(input|prompt)(_tokens?)?$/.test(k)) return { key, label: t('aside.subagentUsageInput'), text: value.toLocaleString() };
      if (/^(output|completion)(_tokens?)?$/.test(k)) return { key, label: t('aside.subagentUsageOutput'), text: value.toLocaleString() };
      if (/^(total_)?tokens?$/.test(k)) return { key, label: t('aside.subagentUsageTokens'), text: value.toLocaleString() };
      return { key, label: key, text: value.toLocaleString() };
    });
}

const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

/** The recorded output with the values hidden from the agent masked (the desktop covers them until revealed). */
export function maskedSshOutput(run: Pick<SshExecRun, 'output' | 'redactedValues'>): string {
  const chunks = run.output.map((chunk) => ({ stream: chunk.stream, data: chunk.data.replace(ANSI, '') }));
  return maskSshExecOutput(chunks, run.redactedValues)
    .map((segments) => segments.map((segment) => (segment.redacted ? '••••••' : segment.text)).join(''))
    .join('');
}

/** The plain-text fallback terminal keeps this much of the latest output. */
export const PLAIN_TERMINAL_LIMIT = 64 * 1024;

/**
 * Terminal output as plain text, for builds without the xterm WebView:
 * escape sequences dropped, backspace and a lone carriage return (which
 * redraws the line, as prompts and progress bars do) applied, other control
 * characters removed. Keeps the last `limit` characters.
 */
export function appendPlainTerminal(current: string, data: string, limit = PLAIN_TERMINAL_LIMIT): string {
  const clean = data.slice(-limit * 2).replace(ANSI, '').replace(/\r\n/g, '\n');
  let text = current;
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (char === '\n' || char === '\t') {
      text += char;
    } else if (char === '\r') {
      // A carriage return at the end of a chunk is usually half of a split \r\n.
      if (index < clean.length - 1) text = text.slice(0, text.lastIndexOf('\n') + 1);
    } else if (char === '\b') {
      if (text && !text.endsWith('\n')) text = text.slice(0, -1);
    } else if (char >= ' ' && char !== '\x7f') {
      text += char;
    }
  }
  return text.length > limit ? text.slice(-limit) : text;
}

// Agent SSH log helpers, ported from the desktop's `session/sshExecTabs.ts`.

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '').replace(/\r\n/g, '\n');
}

/** Lines of output as shown, ignoring a final newline. */
export function countLines(text: string): number {
  if (!text) return 0;
  let lines = 1;
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) lines += 1;
  return text.endsWith('\n') ? lines - 1 : lines;
}

/** A call that failed to run or exited non-zero. */
export function isSshExecFailed(run: Pick<SshExecRun, 'status' | 'exitCode'>): boolean {
  return run.status === 'failed' || (run.exitCode !== undefined && run.exitCode !== 0);
}

/** Plain-text transcript of the given calls, for "copy all". */
export function sshExecTranscript(runs: readonly Pick<SshExecRun, 'command' | 'output'>[]): string {
  return runs.map((run) => {
    const output = stripAnsi(run.output.map((chunk) => chunk.data).join('')).replace(/\n$/, '');
    return output ? `$ ${run.command}\n${output}` : `$ ${run.command}`;
  }).join('\n\n');
}

const pad = (value: number) => String(value).padStart(2, '0');

/** Local wall-clock time of an ISO timestamp, `HH:MM` or `HH:MM:SS`. */
export function formatClock(iso: string | undefined, withSeconds: boolean): string {
  const time = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(time)) return '';
  const date = new Date(time);
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return withSeconds ? `${clock}:${pad(date.getSeconds())}` : clock;
}

/** 1-based ordinal of each distinct turn and the start of its first call. */
export function sshExecTurns(runs: readonly Pick<SshExecRun, 'turnId' | 'startedAt'>[]): Map<string, { ordinal: number; startedAt?: string }> {
  const turns = new Map<string, { ordinal: number; startedAt?: string }>();
  for (const run of runs) {
    if (!run.turnId) continue;
    const turn = turns.get(run.turnId);
    if (!turn) turns.set(run.turnId, { ordinal: turns.size + 1, startedAt: run.startedAt });
    else if (!turn.startedAt && run.startedAt) turn.startedAt = run.startedAt;
  }
  return turns;
}

/** "Clear view" hides every call known at the press, plus older ones paged in later. Session-only. */
export type SshExecClear = { ids: ReadonlySet<string>; before: number };

export function sshExecClearOf(runs: readonly Pick<SshExecRun, 'id' | 'startedAt'>[]): SshExecClear {
  const before = runs.reduce((latest, run) => Math.max(latest, (run.startedAt && Date.parse(run.startedAt)) || 0), 0);
  return { ids: new Set(runs.map((run) => run.id)), before };
}

export function visibleSshExecs<Run extends Pick<SshExecRun, 'id' | 'startedAt'>>(runs: readonly Run[], clear: SshExecClear | undefined): readonly Run[] {
  if (!clear) return runs;
  return runs.filter((run) => {
    if (clear.ids.has(run.id)) return false;
    const started = run.startedAt ? Date.parse(run.startedAt) : NaN;
    return !(Number.isFinite(started) && started <= clear.before);
  });
}

/** `cd` into a path, quoted for a POSIX shell (the desktop's terminal path field). */
export function cdCommand(path: string): string {
  return `cd '${path.replace(/'/g, `'\\''`)}'\r`;
}

/**
 * A path tapped in terminal output, as a workspace file: `:line[:col]`
 * dropped, relative to the shell's directory, `.` and `..` applied. Only
 * files inside the workspace open (the desktop's rule); `~` cannot be
 * resolved on the phone. Null otherwise.
 */
export function resolveTerminalPath(raw: string, cwd: string, root: string): string | null {
  const bare = raw.replace(/(?::\d+){1,2}$/, '');
  if (!bare || bare.startsWith('~') || !root) return null;
  const base = bare.startsWith('/') ? '' : (cwd || root);
  const parts: string[] = [];
  for (const part of `${base}/${bare}`.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  const path = `/${parts.join('/')}`;
  const top = root.replace(/\/+$/, '');
  return path === top || path.startsWith(`${top}/`) ? path : null;
}
