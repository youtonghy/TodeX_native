import { TerminalStream } from '@todex/protocol/terminalStream';
import type { LinkEvents } from './link';
import { createStore, type Store } from './store';

export type TerminalPhase = 'idle' | 'starting' | 'running' | 'stopping' | 'exited' | 'error';

export type TerminalState = {
  phase: TerminalPhase;
  cwd: string;
  shell: string;
  exitCode: number | null;
  error: string;
};

/** Where a terminal starts when the backend has none running under its id. */
export type TerminalLaunch = { cwd: string; workspaceId: string; rows: number; cols: number };

export type TerminalDeps = {
  /** Sends an event-answered command; false when the backend's link is not open. */
  send: (backendId: string, type: string, payload: Record<string, unknown>) => boolean;
  tenantId: (backendId: string) => string;
  listen: (events: LinkEvents) => () => void;
};

const IDLE: TerminalState = { phase: 'idle', cwd: '', shell: '', exitCode: null, error: '' };

/** The backend limits a PTY to 8–200 rows and 20–400 columns (API.md, 终端). */
function clampSize(rows: number, cols: number): { rows: number; cols: number } {
  const fit = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number.isFinite(value) ? value : min)));
  return { rows: fit(rows, 8, 200), cols: fit(cols, 20, 400) };
}

/** A terminal id the backend accepts (`[A-Za-z0-9_-]`), like the desktop's `terminalIdForConversation`. */
export function terminalIdFor(conversationId: string, itemId: string): string {
  const clean = (value: string) => value.replace(/[^a-zA-Z0-9_-]+/g, '_');
  return `term_${clean(conversationId)}_${clean(itemId)}`;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * The workbench's terminals. Each runs in the backend's PTY and outlives the
 * socket: opening one attaches to it (starting it when the backend has none
 * running), output is de-duplicated by `seq`, and a gap or a reconnect
 * attaches again from the last applied `seq`. Ported from the desktop's
 * terminal handling in `useTodeXSession`.
 */
export class Terminals {
  readonly states: Store<Record<string, TerminalState>> = createStore<Record<string, TerminalState>>({});
  private readonly streams = new Map<string, TerminalStream>();
  private readonly launches = new Map<string, TerminalLaunch>();
  /** Attaches waiting for `terminal.attached`; an error instead means a backend without replay. */
  private readonly attaching = new Set<string>();

  constructor(private readonly deps: TerminalDeps) {}

  /** Starts listening to the backends' events; returns a stop function. */
  attach(): () => void {
    return this.deps.listen({
      onOpen: (link) => this.reattachAll(link.id),
      onMessage: (link, message, raw) => this.receive(link.id, message.type, message.payload ?? {}, raw),
      onClose: (link) => {
        for (const key of [...this.attaching]) if (key.startsWith(`${link.id}\n`)) this.attaching.delete(key);
      },
    });
  }

  state(backendId: string, terminalId: string): TerminalState {
    return this.states.get()[terminalKey(backendId, terminalId)] ?? IDLE;
  }

  stream(backendId: string, terminalId: string): TerminalStream {
    const id = terminalKey(backendId, terminalId);
    let stream = this.streams.get(id);
    if (!stream) {
      stream = new TerminalStream();
      this.streams.set(id, stream);
    }
    return stream;
  }

  /** Shows a terminal: attaches to the running one, or starts it in `launch.cwd`. */
  open(backendId: string, terminalId: string, launch: TerminalLaunch): void {
    const id = terminalKey(backendId, terminalId);
    this.launches.set(id, { ...launch, ...clampSize(launch.rows, launch.cols) });
    if (this.state(backendId, terminalId).phase === 'idle') this.patch(id, { phase: 'starting' });
    this.sendAttach(backendId, terminalId);
  }

  /** Starts a fresh shell under an exited terminal's id. */
  restart(backendId: string, terminalId: string): void {
    const launch = this.launches.get(terminalKey(backendId, terminalId));
    if (launch) this.start(backendId, terminalId, launch);
  }

  input(backendId: string, terminalId: string, data: string): void {
    if (!data || this.state(backendId, terminalId).phase !== 'running') return;
    this.deps.send(backendId, 'terminal.input', { terminalId, tenantId: this.deps.tenantId(backendId), data });
  }

  resize(backendId: string, terminalId: string, rows: number, cols: number): void {
    const id = terminalKey(backendId, terminalId);
    const size = clampSize(rows, cols);
    const launch = this.launches.get(id);
    if (launch) {
      if (launch.rows === size.rows && launch.cols === size.cols) return;
      this.launches.set(id, { ...launch, ...size });
    }
    if (this.state(backendId, terminalId).phase !== 'running') return;
    this.deps.send(backendId, 'terminal.resize', { terminalId, tenantId: this.deps.tenantId(backendId), ...size });
  }

  clear(backendId: string, terminalId: string): void {
    this.stream(backendId, terminalId).clear();
    this.deps.send(backendId, 'terminal.clear', { terminalId, tenantId: this.deps.tenantId(backendId) });
  }

  /** Stops the shell and forgets the terminal (its tab closed). */
  close(backendId: string, terminalId: string): void {
    const id = terminalKey(backendId, terminalId);
    const { phase } = this.state(backendId, terminalId);
    if (phase === 'running' || phase === 'starting' || phase === 'stopping') {
      this.deps.send(backendId, 'terminal.stop', { terminalId, tenantId: this.deps.tenantId(backendId), force: true });
    }
    this.launches.delete(id);
    this.attaching.delete(id);
    this.streams.delete(id);
    this.states.set(({ [id]: _removed, ...rest }) => rest);
  }

  private sendAttach(backendId: string, terminalId: string): void {
    const id = terminalKey(backendId, terminalId);
    const launch = this.launches.get(id);
    if (!launch) return;
    const { seq } = this.stream(backendId, terminalId);
    const sent = this.deps.send(backendId, 'terminal.attach', {
      terminalId,
      tenantId: this.deps.tenantId(backendId),
      ...(seq > 0 ? { since: seq } : {}),
      rows: launch.rows,
      cols: launch.cols,
    });
    // Not connected: the link's next open attaches again.
    if (sent) this.attaching.add(id);
  }

  private start(backendId: string, terminalId: string, launch: TerminalLaunch): void {
    const id = terminalKey(backendId, terminalId);
    this.stream(backendId, terminalId).restart();
    this.patch(id, { phase: 'starting', exitCode: null, error: '' });
    this.deps.send(backendId, 'terminal.start', {
      terminalId,
      tenantId: this.deps.tenantId(backendId),
      ...(launch.workspaceId ? { workspaceId: launch.workspaceId } : {}),
      cwd: launch.cwd,
      rows: launch.rows,
      cols: launch.cols,
    });
  }

  private reattachAll(backendId: string): void {
    for (const id of this.launches.keys()) {
      const [owner, terminalId] = id.split('\n');
      if (owner === backendId && terminalId) this.sendAttach(backendId, terminalId);
    }
  }

  private receive(backendId: string, type: string, payload: Record<string, unknown>, raw: Record<string, unknown>): void {
    if (!type.startsWith('terminal.') && type !== 'error') return;
    const terminalId = text(payload.terminalId) || text(raw.pane_id);
    const id = terminalKey(backendId, terminalId);
    // Only terminals this app opened; others (the desktop's) are not ours to show.
    if (!terminalId || !this.launches.has(id)) return;

    switch (type) {
      case 'terminal.output': {
        const data = text(payload.data);
        const seq = typeof payload.seq === 'number' ? payload.seq : undefined;
        if (data && this.stream(backendId, terminalId).applyOutput(data, seq) === 'gap') this.sendAttach(backendId, terminalId);
        return;
      }
      case 'terminal.cleared':
        this.stream(backendId, terminalId).clear();
        return;
      case 'terminal.attached': {
        this.attaching.delete(id);
        if (payload.running !== true) {
          const launch = this.launches.get(id);
          // A terminal stopped on purpose (or whose shell exited) stays exited until restarted.
          const { phase } = this.state(backendId, terminalId);
          if (launch && (phase === 'starting' || phase === 'idle')) this.start(backendId, terminalId, launch);
          else this.patch(id, { phase: phase === 'error' ? 'error' : 'exited' });
          return;
        }
        this.stream(backendId, terminalId).applyAttached({
          reset: payload.reset === true,
          data: text(payload.data),
          seq: typeof payload.seq === 'number' ? payload.seq : 0,
        });
        this.patch(id, { phase: 'running', cwd: text(payload.cwd), shell: text(payload.shell), error: '' });
        return;
      }
      case 'terminal.started':
        this.patch(id, { phase: 'running', cwd: text(payload.cwd), shell: text(payload.shell), exitCode: null, error: '' });
        return;
      case 'terminal.stopping':
        this.patch(id, { phase: 'stopping' });
        return;
      case 'terminal.exited':
        this.patch(id, { phase: 'exited', exitCode: typeof payload.exitCode === 'number' ? payload.exitCode : null });
        return;
      case 'terminal.error': {
        const error = text(payload.error) || text(payload.message);
        this.patch(id, { phase: 'error', error });
        if (error) this.stream(backendId, terminalId).append(`\r\n${error}\r\n`);
        return;
      }
      case 'error': {
        // A backend without `terminal.attach` (no `terminalReplay`) rejects
        // it: start the shell directly, as the desktop falls back to start.
        if (this.attaching.delete(id)) {
          const launch = this.launches.get(id);
          if (launch) this.start(backendId, terminalId, launch);
          return;
        }
        this.patch(id, { phase: 'error', error: text(payload.message) || text(payload.error) });
        return;
      }
      default:
    }
  }

  private patch(id: string, patch: Partial<TerminalState>): void {
    this.states.set((all) => ({ ...all, [id]: { ...(all[id] ?? IDLE), ...patch } }));
  }
}

/** The `states` key of one backend's terminal. */
export function terminalKey(backendId: string, terminalId: string): string {
  return `${backendId}\n${terminalId}`;
}
