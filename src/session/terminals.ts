import { isLocalTerminalHost } from '@todex/protocol/ssh';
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
  /** The program's window title (OSC 0 / 2), '' until it sets one. */
  title: string;
  /** The SSH host the shell runs on (`Local` for the backend machine), '' for a workspace shell. */
  sshHost: string;
};

/**
 * Where a terminal starts when the backend has none running under its id.
 * With `ssh`, the backend runs `ssh -tt <host>` instead (`Local`: the backend
 * user's login shell) and ignores `cwd` and `workspaceId`.
 */
export type TerminalLaunch = { cwd: string; workspaceId: string; rows: number; cols: number; ssh?: { host: string } };

export type TerminalDeps = {
  /** Sends an event-answered command; false when the backend's link is not open. */
  send: (backendId: string, type: string, payload: Record<string, unknown>) => boolean;
  tenantId: (backendId: string) => string;
  listen: (events: LinkEvents) => () => void;
  /** Whether new shells load the backend's shell integration (Settings); omitted from `terminal.start` when absent. */
  shellIntegration?: () => boolean;
};

export const IDLE_TERMINAL: TerminalState = { phase: 'idle', cwd: '', shell: '', exitCode: null, error: '', title: '', sshHost: '' };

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

/** `ssh: { host }` of `terminal.started` / `terminal.attached`. */
function sshHostOf(value: unknown): string {
  return value && typeof value === 'object' && 'host' in value ? text(value.host) : '';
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
  /** An SSH password waiting for its terminal's next start; dropped once sent. */
  private readonly passwords = new Map<string, string>();
  /** Mounted pane refcounts: reconnects reattach mounted terminals instead of every historical tab. */
  private readonly mounted = new Map<string, number>();
  /** Terminals that have been mounted by a pane at least once (so headless unit tests keep direct open/reattach behavior). */
  private readonly trackedByPane = new Set<string>();
  /** Most recent touch timestamp per terminal for pruning idle unmounted streams. */
  private readonly touchedAt = new Map<string, number>();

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
    return this.states.get()[terminalKey(backendId, terminalId)] ?? IDLE_TERMINAL;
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

  /** Marks a terminal pane mounted so reconnects prioritize live views and unmounted exited streams can be pruned. */
  acquire(backendId: string, terminalId: string): () => void {
    const id = terminalKey(backendId, terminalId);
    this.trackedByPane.add(id);
    this.mounted.set(id, (this.mounted.get(id) ?? 0) + 1);
    this.touchedAt.set(id, Date.now());
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.mounted.get(id) ?? 1) - 1;
      if (next > 0) this.mounted.set(id, next);
      else this.mounted.delete(id);
      this.pruneIdleStreams();
    };
  }

  /** Shows a terminal: attaches to the running one, or starts it in `launch.cwd`. */
  open(backendId: string, terminalId: string, launch: TerminalLaunch): void {
    const id = terminalKey(backendId, terminalId);
    this.launches.set(id, { ...launch, ...clampSize(launch.rows, launch.cols) });
    this.touchedAt.set(id, Date.now());
    if (this.state(backendId, terminalId).phase === 'idle') this.patch(id, { phase: 'starting' });
    this.sendAttach(backendId, terminalId);
  }

  /**
   * Shows a terminal like `open`; an SSH terminal that must start sends
   * `password` with that start only (it is not kept for restarts).
   */
  openWithPassword(backendId: string, terminalId: string, launch: TerminalLaunch, password: string | undefined): void {
    if (password) this.passwords.set(terminalKey(backendId, terminalId), password);
    this.open(backendId, terminalId, launch);
  }

  /** Starts a fresh shell under an exited terminal's id (an SSH one reconnects, with `password` if given). */
  restart(backendId: string, terminalId: string, password?: string): void {
    const id = terminalKey(backendId, terminalId);
    const launch = this.launches.get(id);
    if (!launch) return;
    if (password) this.passwords.set(id, password);
    this.start(backendId, terminalId, launch);
  }

  /** Asks the shell to end (the desktop's Stop); closing the tab stops it by force instead. */
  stop(backendId: string, terminalId: string): void {
    const { phase } = this.state(backendId, terminalId);
    if (phase !== 'running' && phase !== 'starting') return;
    this.deps.send(backendId, 'terminal.stop', { terminalId, tenantId: this.deps.tenantId(backendId) });
  }

  /** The program's title, reported by the terminal page. */
  setTitle(backendId: string, terminalId: string, title: string): void {
    const id = terminalKey(backendId, terminalId);
    if (this.launches.has(id) && this.state(backendId, terminalId).title !== title) this.patch(id, { title });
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
    this.passwords.delete(id);
    this.attaching.delete(id);
    this.streams.delete(id);
    this.mounted.delete(id);
    this.trackedByPane.delete(id);
    this.touchedAt.delete(id);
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
    this.patch(id, { phase: 'starting', exitCode: null, error: '', title: '' });
    const password = this.passwords.get(id);
    this.passwords.delete(id);
    // As the desktop's `sendTerminalStart`: a workspace shell and the backend
    // machine's own (`Local`) take the switch; other SSH hosts ignore it.
    const shellIntegration = this.deps.shellIntegration && (!launch.ssh || isLocalTerminalHost(launch.ssh.host))
      ? { shellIntegration: this.deps.shellIntegration() }
      : {};
    this.deps.send(backendId, 'terminal.start', {
      terminalId,
      tenantId: this.deps.tenantId(backendId),
      ...(launch.workspaceId && !launch.ssh ? { workspaceId: launch.workspaceId } : {}),
      cwd: launch.cwd,
      rows: launch.rows,
      cols: launch.cols,
      ...(launch.ssh ? { ssh: { host: launch.ssh.host, ...(password ? { password } : {}) } } : {}),
      ...shellIntegration,
    });
  }

  private pruneIdleStreams(): void {
    const MAX_UNMOUNTED_STREAMS = 8;
    const unmounted = [...this.streams.keys()]
      .filter((id) => this.trackedByPane.has(id) && !this.mounted.has(id))
      .sort((a, b) => (this.touchedAt.get(a) ?? 0) - (this.touchedAt.get(b) ?? 0));
    while (unmounted.length > MAX_UNMOUNTED_STREAMS) {
      const oldest = unmounted.shift();
      if (!oldest) break;
      const phase = this.states.get()[oldest]?.phase ?? 'idle';
      if (phase === 'exited' || phase === 'error' || phase === 'idle') {
        this.streams.delete(oldest);
        this.launches.delete(oldest);
        this.trackedByPane.delete(oldest);
        this.touchedAt.delete(oldest);
      } else {
        // Running unmounted terminal: keep launch metadata so remount reattaches, drop its buffered stream.
        this.streams.delete(oldest);
      }
    }
  }

  private reattachAll(backendId: string): void {
    for (const id of this.launches.keys()) {
      const [owner, terminalId] = id.split('\n');
      if (owner !== backendId || !terminalId) continue;
      // Skip terminals whose pane is unmounted: remounting calls `open()` which reattaches cleanly.
      if (this.trackedByPane.has(id) && !this.mounted.has(id)) continue;
      this.sendAttach(backendId, terminalId);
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
        this.patch(id, { phase: 'running', cwd: text(payload.cwd), shell: text(payload.shell), error: '', sshHost: sshHostOf(payload.ssh) });
        return;
      }
      case 'terminal.started':
        this.patch(id, { phase: 'running', cwd: text(payload.cwd), shell: text(payload.shell), exitCode: null, error: '', sshHost: sshHostOf(payload.ssh) });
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
    this.states.set((all) => ({ ...all, [id]: { ...(all[id] ?? IDLE_TERMINAL), ...patch } }));
  }
}

/** The `states` key of one backend's terminal. */
export function terminalKey(backendId: string, terminalId: string): string {
  return `${backendId}\n${terminalId}`;
}
