import type { ManagedHost, SshHost, SshHostImportResult, SshTestResult } from '@todex/protocol/ssh';
import type { V2ApiClient } from '@todex/protocol/v2';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

/** The calls the terminal page makes; a `V2ApiClient` has them all. */
export type SshHostsApi = Pick<V2ApiClient, 'listSshHosts' | 'createSshHost' | 'updateSshHost' | 'deleteSshHost' | 'testSshHost' | 'disconnectSshHost' | 'setSshHostAgentAccess' | 'importSshHosts'>;

export type SshHostsState = { status: 'idle' | 'loading' | 'ready' | 'error'; hosts: SshHost[]; localTerminal: boolean; error: string };

const IDLE: SshHostsState = { status: 'idle', hosts: [], localTerminal: false, error: '' };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The SSH hosts of each backend (`/v2/ssh/hosts`, defined on the backend's
 * machine), for the terminal page: listed, added, edited and removed (TodeX-
 * managed hosts only; `~/.ssh/config` hosts are read-only), tested and
 * disconnected. Ported from the desktop's `SshHostsTab`.
 */
export class SshHosts {
  readonly byBackend: Store<Record<string, SshHostsState>> = createStore<Record<string, SshHostsState>>({});

  constructor(private readonly api: (backendId: string) => SshHostsApi | null) {}

  get(backendId: string): SshHostsState {
    return this.byBackend.get()[backendId] ?? IDLE;
  }

  async refresh(backendId: string): Promise<void> {
    const api = this.api(backendId);
    if (!api) return;
    this.patch(backendId, { status: 'loading', error: '' });
    try {
      const result = await api.listSshHosts();
      this.patch(backendId, { status: 'ready', hosts: result.hosts, localTerminal: result.localTerminal === true, error: '' });
    } catch (error) {
      this.patch(backendId, { status: 'error', error: message(error) });
    }
  }

  /** Adds a managed host, or replaces `previousAlias` (which may rename it). Throws what the backend refused. */
  async save(backendId: string, host: ManagedHost, previousAlias?: string): Promise<void> {
    const api = this.require(backendId);
    if (previousAlias) await api.updateSshHost(previousAlias, host);
    else await api.createSshHost(host);
    await this.refresh(backendId);
  }

  /**
   * Imports an `ssh_config` snippet: each Host block becomes a managed host;
   * `~/.ssh/config` is left alone (the desktop's `SshImportDialog`). Throws
   * what the backend refused; entries it skipped come back in `errors`.
   */
  async importConfig(backendId: string, text: string): Promise<SshHostImportResult> {
    const result = await this.require(backendId).importSshHosts(text);
    if (result.hosts.length) await this.refresh(backendId);
    return result;
  }

  async remove(backendId: string, alias: string): Promise<void> {
    await this.require(backendId).deleteSshHost(alias);
    this.patch(backendId, { hosts: this.get(backendId).hosts.filter((host) => host.alias !== alias) });
  }

  test(backendId: string, alias: string, password?: string): Promise<SshTestResult> {
    return this.require(backendId).testSshHost(alias, password);
  }

  async disconnect(backendId: string, alias: string): Promise<void> {
    await this.require(backendId).disconnectSshHost(alias);
  }

  async setAgentAccess(backendId: string, alias: string, enabled: boolean): Promise<void> {
    const result = await this.require(backendId).setSshHostAgentAccess(alias, enabled);
    this.patch(backendId, { hosts: this.get(backendId).hosts.map((host) => (host.alias === alias ? { ...host, agentAccess: result.agentAccess } : host)) });
  }

  private require(backendId: string): SshHostsApi {
    const api = this.api(backendId);
    if (!api) throw new Error('not connected');
    return api;
  }

  private patch(backendId: string, patch: Partial<SshHostsState>): void {
    this.byBackend.set((all) => ({ ...all, [backendId]: { ...(all[backendId] ?? IDLE), ...patch } }));
  }
}

/** A terminal this client opened on an SSH host (or `Local`), kept so it can be reopened after a restart. */
export type SshTerminalEntry = { id: string; host: string; openedAt: number };

const TERMINALS_KEY = 'ssh.terminals.v1';

/**
 * This client's SSH terminals per backend (the desktop's "SSH terminals of
 * this client"). The shells run in the backend's PTY and outlive the app, so
 * the list is stored and reopening one attaches to it again.
 */
export class SshTerminalList {
  readonly byBackend: Store<Record<string, SshTerminalEntry[]>> = createStore<Record<string, SshTerminalEntry[]>>({});
  private loading: Promise<void> | null = null;
  private changed = false;

  constructor(
    private readonly kv: KeyValueStore = keyValueStore,
    private readonly now: () => number = Date.now,
    private readonly random: () => string = () => Math.random().toString(36).slice(2, 8),
  ) {}

  hydrate(): Promise<void> {
    this.loading ??= this.kv.getJson(TERMINALS_KEY).catch(() => null).then((value) => {
      if (this.changed || !value || typeof value !== 'object' || Array.isArray(value)) return;
      const stored: Record<string, SshTerminalEntry[]> = {};
      for (const [backendId, list] of Object.entries(value)) {
        if (!Array.isArray(list)) continue;
        stored[backendId] = list.flatMap((entry: unknown) => {
          if (!entry || typeof entry !== 'object') return [];
          const { id, host, openedAt } = entry as Record<string, unknown>;
          return typeof id === 'string' && typeof host === 'string' && typeof openedAt === 'number' ? [{ id, host, openedAt }] : [];
        });
      }
      this.byBackend.set(stored);
    });
    return this.loading;
  }

  /** A new terminal on `host`; its id is one the backend accepts (`[A-Za-z0-9_-]`). */
  add(backendId: string, host: string): SshTerminalEntry {
    const entry: SshTerminalEntry = { id: `term_ssh_${host.replace(/[^a-zA-Z0-9_-]+/g, '_')}_${this.now().toString(36)}${this.random()}`, host, openedAt: this.now() };
    this.update((all) => ({ ...all, [backendId]: [...(all[backendId] ?? []), entry] }));
    return entry;
  }

  remove(backendId: string, id: string): void {
    this.update((all) => ({ ...all, [backendId]: (all[backendId] ?? []).filter((entry) => entry.id !== id) }));
  }

  private update(change: (all: Record<string, SshTerminalEntry[]>) => Record<string, SshTerminalEntry[]>): void {
    this.changed = true;
    this.byBackend.set(change);
    void this.kv.setJson(TERMINALS_KEY, this.byBackend.get()).catch(() => {
      // Forgetting the list only loses the shortcut; the shells keep running.
    });
  }
}
