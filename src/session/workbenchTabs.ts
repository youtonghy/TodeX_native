import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import { isLoopbackUrl } from '@todex/protocol/loopback';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import type { LiveViewPlacement, LiveViewTool, WorkbenchSharing } from './preferences';
import { createStore, type Store } from './store';

/** Tabs the user opens and closes (the desktop's + menu). The browser needs the `preview-server` native module. */
export const USER_TAB_TYPES = ['terminal', 'files', 'git-diff', 'browser', 'chat'] as const;

/** Side chats one conversation's workbench may hold (the desktop's `MAX_SIDE_CHATS`). */
export const MAX_SIDE_CHATS = 4;
export type UserTabType = (typeof USER_TAB_TYPES)[number];

/**
 * Tabs that are always there while the conversation has runs of their kind:
 * they cannot be closed and are never stored (the desktop's system tabs).
 */
export const SYSTEM_TAB_TYPES = ['subagents', 'agent-calls', 'ssh-exec', 'agent-browser', 'agent-computer', 'agent-camera'] as const;
export type SystemTabType = (typeof SYSTEM_TAB_TYPES)[number];

/**
 * `path`: the file a Files tab shows (a path tapped in a terminal, the desktop's `target.filePath`).
 * `url`: the page a Browser tab shows, as the backend host names it (the desktop's `target.url`).
 * `file`: the workspace HTML file a Browser tab shows instead, read and
 * loaded as inline HTML (the desktop's browser `target.filePath`).
 * `conversationId`: the conversation a Chat tab (a side chat) shows; none
 * while it is a draft, which lives in memory only (the desktop's `chat`).
 */
export type WorkbenchItem = { id: string; type: UserTabType; path?: string; url?: string; file?: string; conversationId?: string };
/** `activeId` is a user tab's id, a system tab's type, or '' for the first tab. */
export type WorkbenchTabsState = { items: WorkbenchItem[]; activeId: string };

const EMPTY: WorkbenchTabsState = { items: [], activeId: '' };
const TABS_KEY = 'workbench.tabs.v1';

/** One conversation's workbench, keyed like the desktop's `conversation` sharing mode. */
export function workbenchScope(backendId: string, conversationId: string): string {
  return JSON.stringify([backendId, conversationId]);
}

/** What a workbench belongs to: a conversation, and the workspace it is in ('' for none). */
export type WorkbenchOwner = { backendId: string; conversationId: string; workspaceId: string };

/**
 * The workbench a conversation shows under the Settings → General sharing
 * mode (the desktop's `workbenchScopeKey`): its own, or, shared per
 * workspace, the one every conversation of its workspace shows. A
 * conversation outside any workspace keeps its own either way.
 */
export function workbenchScopeFor(owner: WorkbenchOwner, sharing: WorkbenchSharing): string {
  if (sharing === 'workspace' && owner.workspaceId) return JSON.stringify(['workspace', owner.backendId, owner.workspaceId]);
  return workbenchScope(owner.backendId, owner.conversationId);
}

/**
 * The id the workbench's terminals are named after (`terminalIdFor`): the
 * conversation, or its workspace when the workbench is shared, so every
 * conversation of the workspace shows the same shells (the desktop names
 * them after the scope key).
 */
export function workbenchTerminalOwner(owner: WorkbenchOwner, sharing: WorkbenchSharing): string {
  return sharing === 'workspace' && owner.workspaceId ? `ws-${owner.workspaceId}` : owner.conversationId;
}

export function isUserTabType(value: unknown): value is UserTabType {
  return typeof value === 'string' && (USER_TAB_TYPES as readonly string[]).includes(value);
}

export function isSystemTabType(value: unknown): value is SystemTabType {
  return typeof value === 'string' && (SYSTEM_TAB_TYPES as readonly string[]).includes(value);
}

function parseTabs(value: unknown): WorkbenchTabsState | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.items)) return null;
  const items: WorkbenchItem[] = [];
  for (const entry of record.items) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    if (typeof item.id === 'string' && item.id && isUserTabType(item.type) && !items.some((other) => other.id === item.id)) {
      // A side chat comes back only with the conversation it showed.
      const conversationId = item.type === 'chat' && typeof item.conversationId === 'string' ? item.conversationId : '';
      if (item.type === 'chat' && !conversationId) continue;
      items.push({
        id: item.id,
        type: item.type,
        ...(item.type === 'files' && typeof item.path === 'string' && item.path ? { path: item.path } : {}),
        ...(item.type === 'browser' && typeof item.url === 'string' && isLoopbackUrl(item.url) ? { url: item.url } : {}),
        ...(item.type === 'browser' && typeof item.file === 'string' && item.file.startsWith('/') && !(typeof item.url === 'string' && isLoopbackUrl(item.url)) ? { file: item.file } : {}),
        ...(conversationId ? { conversationId } : {}),
      });
    }
  }
  const activeId = typeof record.activeId === 'string' ? record.activeId : '';
  return { items, activeId };
}

/** Where this device shows each agent desktop tool's live view (Settings → Agent desktop tools). */
export type LiveViewPlacements = Record<LiveViewTool, LiveViewPlacement>;

/**
 * The system tabs a runtime has something to show in, in tab order. The agent
 * browser's ("Browser use") is there while the agent has a tab open or has
 * used the browser in this conversation, Computer Use's while the agent
 * controls the screen, waits for the host or has acted in this conversation,
 * the agent camera's while it records or after a recording ended;
 * each only where the device shows that live view in the workbench (else it
 * is a card above the composer). The desktop opens them as closable session
 * tabs, the phone keeps them with the other system tabs.
 */
export function systemTabsFor(
  runtime: Pick<ConversationRuntime, 'subagents' | 'agentCalls' | 'sshExecs' | 'desktopBrowser' | 'desktopComputer' | 'desktopCamera'> | null | undefined,
  placements: LiveViewPlacements,
): SystemTabType[] {
  if (!runtime) return [];
  const computer = runtime.desktopComputer;
  const camera = runtime.desktopCamera;
  return SYSTEM_TAB_TYPES.filter((type) => (
    type === 'subagents' ? runtime.subagents.length > 0
      : type === 'agent-calls' ? runtime.agentCalls.length > 0
        : type === 'ssh-exec' ? runtime.sshExecs.length > 0
          : type === 'agent-browser'
            ? placements.browser === 'workbench' && (runtime.desktopBrowser.tabOpen === true || runtime.desktopBrowser.actions.length > 0)
            : type === 'agent-computer'
              ? placements.computer === 'workbench' && (computer.active || computer.awaitingHost === true || computer.actions.length > 0)
              : placements.camera === 'workbench' && (camera.active || camera.lastEnded !== undefined)
  ));
}

/**
 * The open workbench tabs of each conversation: added, closed and selected
 * here, remembered per conversation (the desktop's `workbenchTabs.v1` store).
 */
export class WorkbenchTabs {
  readonly byScope: Store<Record<string, WorkbenchTabsState>> = createStore<Record<string, WorkbenchTabsState>>({});
  private readonly loading = new Map<string, Promise<void>>();
  private readonly changed = new Set<string>();

  constructor(
    private readonly kv: KeyValueStore = keyValueStore,
    private readonly newId: () => string = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  ) {}

  get(scope: string): WorkbenchTabsState {
    return this.byScope.get()[scope] ?? EMPTY;
  }

  /** Loads a conversation's stored tabs once. */
  hydrate(scope: string): Promise<void> {
    let pending = this.loading.get(scope);
    if (!pending) {
      pending = this.kv.getJson(`${TABS_KEY}:${scope}`).catch(() => null).then((value) => {
        const stored = parseTabs(value);
        // Tabs changed before the stored ones arrived win.
        if (stored && !this.changed.has(scope)) this.byScope.set((all) => ({ ...all, [scope]: stored }));
      });
      this.loading.set(scope, pending);
    }
    return pending;
  }

  add(scope: string, type: UserTabType): WorkbenchItem {
    const item: WorkbenchItem = { id: `${type}-${this.newId()}`, type };
    this.update(scope, (state) => ({ items: [...state.items, item], activeId: item.id }));
    return item;
  }

  /** Adds a side chat tab (a draft until its conversation exists); null
   * once {@link MAX_SIDE_CHATS} are open. */
  addChat(scope: string): WorkbenchItem | null {
    if (this.get(scope).items.filter((item) => item.type === 'chat').length >= MAX_SIDE_CHATS) return null;
    return this.add(scope, 'chat');
  }

  /**
   * Shows `conversationId` in side chat tab `id` (none: a new draft there).
   * A conversation another side chat tab already shows is selected there
   * instead, since one conversation is open in one place at a time. Returns
   * the id of the tab that shows it.
   */
  setChat(scope: string, id: string, conversationId: string | undefined): string {
    const other = conversationId
      ? this.get(scope).items.find((item) => item.id !== id && item.type === 'chat' && item.conversationId === conversationId)
      : undefined;
    if (other) {
      this.select(scope, other.id);
      return other.id;
    }
    this.update(scope, (state) => {
      const item = state.items.find((entry) => entry.id === id);
      if (!item || item.type !== 'chat' || item.conversationId === conversationId) return state;
      const { conversationId: _previous, ...rest } = item;
      const next: WorkbenchItem = conversationId ? { ...rest, conversationId } : rest;
      return { ...state, items: state.items.map((entry) => (entry.id === id ? next : entry)) };
    });
    return id;
  }

  /** Shows a file in the Files tab (the first one, or a new one), and selects it. */
  openFile(scope: string, path: string): void {
    const existing = this.get(scope).items.find((item) => item.type === 'files');
    if (!existing) {
      const item: WorkbenchItem = { id: `files-${this.newId()}`, type: 'files', path };
      this.update(scope, (state) => ({ items: [...state.items, item], activeId: item.id }));
      return;
    }
    this.update(scope, (state) => ({
      items: state.items.map((item) => (item.id === existing.id ? { ...item, path } : item)),
      activeId: existing.id,
    }));
  }

  /** Selects the Git diff tab (the first one, or a new one): the desktop's `/diff`. */
  openGitDiff(scope: string): void {
    const existing = this.get(scope).items.find((item) => item.type === 'git-diff');
    if (existing) this.select(scope, existing.id);
    else this.add(scope, 'git-diff');
  }

  /**
   * Remembers the page a Browser tab shows, so it opens again there; a workspace file it showed gives way.
   */
  setUrl(scope: string, id: string, url: string): void {
    this.update(scope, (state) => {
      const item = state.items.find((entry) => entry.id === id);
      if (!item || item.type !== 'browser' || (item.url === url && !item.file)) return state;
      const { file: _file, ...rest } = item;
      return { ...state, items: state.items.map((entry) => (entry.id === id ? { ...rest, url } : entry)) };
    });
  }

  /**
   * Shows a loopback web URL in the Browser tab (the first one, or a new one),
   * replacing any workspace HTML file it showed, and selects it.
   */
  openBrowserUrl(scope: string, url: string): void {
    if (!isLoopbackUrl(url)) return;
    const existing = this.get(scope).items.find((item) => item.type === 'browser');
    if (!existing) {
      const item: WorkbenchItem = { id: `browser-${this.newId()}`, type: 'browser', url };
      this.update(scope, (state) => ({ items: [...state.items, item], activeId: item.id }));
      return;
    }
    const { file: _file, ...rest } = existing;
    this.update(scope, (state) => ({
      items: state.items.map((item) => (item.id === existing.id ? { ...rest, url } : item)),
      activeId: existing.id,
    }));
  }

  /**
   * Opens a conversation in a side chat tab: selects an existing side chat
   * showing it or opens a new one up to {@link MAX_SIDE_CHATS}.
   */
  openChat(scope: string, conversationId: string): WorkbenchItem | null {
    const existing = this.get(scope).items.find((item) => item.type === 'chat' && item.conversationId === conversationId);
    if (existing) {
      this.select(scope, existing.id);
      return existing;
    }
    const created = this.addChat(scope);
    if (!created) return null;
    const finalId = this.setChat(scope, created.id, conversationId);
    return this.get(scope).items.find((item) => item.id === finalId) ?? created;
  }

  /**
   * Shows a workspace HTML file in the Browser tab (the first one, or a new
   * one), and selects it: the desktop opens a chat link to such a file there.
   */
  openWebFile(scope: string, path: string): void {
    const existing = this.get(scope).items.find((item) => item.type === 'browser');
    if (!existing) {
      const item: WorkbenchItem = { id: `browser-${this.newId()}`, type: 'browser', file: path };
      this.update(scope, (state) => ({ items: [...state.items, item], activeId: item.id }));
      return;
    }
    const { url: _url, ...rest } = existing;
    this.update(scope, (state) => ({
      items: state.items.map((item) => (item.id === existing.id ? { ...rest, file: path } : item)),
      activeId: existing.id,
    }));
  }

  /** Closes a user tab; the one before it (or after, for the first) becomes active. */
  close(scope: string, id: string): void {
    this.update(scope, (state) => {
      const index = state.items.findIndex((item) => item.id === id);
      if (index < 0) return state;
      const items = state.items.filter((item) => item.id !== id);
      const activeId = state.activeId === id ? items[Math.max(0, index - 1)]?.id ?? '' : state.activeId;
      return { items, activeId };
    });
  }

  select(scope: string, id: string): void {
    this.update(scope, (state) => (state.activeId === id ? state : { ...state, activeId: id }));
  }

  private update(scope: string, change: (state: WorkbenchTabsState) => WorkbenchTabsState): void {
    const current = this.get(scope);
    const next = change(current);
    if (next === current) return;
    this.changed.add(scope);
    this.byScope.set((all) => ({ ...all, [scope]: next }));
    // A system tab is only selected for this visit, never restored; a side
    // chat that was never sent has nothing to come back to.
    const items = next.items.filter((item) => item.type !== 'chat' || item.conversationId);
    const activeId = isSystemTabType(next.activeId) || !items.some((item) => item.id === next.activeId) ? '' : next.activeId;
    const stored = { items, activeId };
    void this.kv.setJson(`${TABS_KEY}:${scope}`, stored).catch(() => {
      // Not remembering the tabs is harmless; the next change retries.
    });
  }
}

export const workbenchTabs = new WorkbenchTabs();

/**
 * Which runs of the viewed conversation were already known, so that only
 * new ones bring their tab forward. Ported from the desktop's `RunWatch`
 * (`session/sshExecTabs.ts`).
 */
export type RunWatch = { conversationId: string; seen: Set<string> | null; sequence: number };

export function createRunWatch(): RunWatch {
  return { conversationId: '', seen: null, sequence: 0 };
}

/**
 * The runs of the viewed conversation that started after it became the
 * viewed one. The first runtime seen for a conversation and updates that did
 * not advance the applied sequence (history paged in below the window) only
 * mark their runs as known, so replayed history never opens their tab. Each
 * id is reported at most once per activation.
 */
export function takeNewRuns<Run extends { id: string }>(
  watch: RunWatch,
  conversationId: string,
  runs: readonly Run[] | undefined,
  appliedSequence: number,
): Run[] {
  if (watch.conversationId !== conversationId) {
    watch.conversationId = conversationId;
    watch.seen = null;
    watch.sequence = 0;
  }
  if (!conversationId || !runs) return [];
  const seeding = !watch.seen || appliedSequence <= watch.sequence;
  const seen = watch.seen ?? new Set<string>();
  watch.seen = seen;
  watch.sequence = Math.max(watch.sequence, appliedSequence);
  const fresh: Run[] = [];
  for (const run of runs) {
    if (seen.has(run.id)) continue;
    seen.add(run.id);
    if (!seeding) fresh.push(run);
  }
  return fresh;
}

/** Which agent-browser tab lifetime of the viewed conversation was already known (the desktop's `AgentBrowserWatch`). */
export type AgentBrowserTabWatch = { conversationId: string; seeded: boolean; sequence: number; tabSince: string };

export function createAgentBrowserTabWatch(): AgentBrowserTabWatch {
  return { conversationId: '', seeded: false, sequence: 0, tabSince: '' };
}

/**
 * Whether the viewed conversation's agent browser started a new tab lifetime
 * (`desktopBrowser.tabSince` changed) after it became the viewed one. Like
 * `takeNewRuns`, the first runtime seen and updates that did not advance the
 * applied sequence only record it. Ported from the desktop's
 * `takeNewAgentBrowserTab` (`session/agentBrowserTabs.ts`).
 */
export function takeNewAgentBrowserTab(
  watch: AgentBrowserTabWatch,
  conversationId: string,
  runtime: Pick<ConversationRuntime, 'desktopBrowser' | 'appliedSequence'> | undefined,
): boolean {
  if (watch.conversationId !== conversationId) {
    watch.conversationId = conversationId;
    watch.seeded = false;
    watch.sequence = 0;
    watch.tabSince = '';
  }
  if (!conversationId || !runtime) return false;
  const seeding = !watch.seeded || runtime.appliedSequence <= watch.sequence;
  const tabSince = runtime.desktopBrowser.tabSince ?? '';
  const started = tabSince !== '' && tabSince !== watch.tabSince;
  watch.seeded = true;
  watch.sequence = Math.max(watch.sequence, runtime.appliedSequence);
  watch.tabSince = tabSince;
  return started && !seeding;
}

/** Whether the viewed conversation's agent was already known to use the computer (the desktop's `AgentComputerWatch`). */
export type AgentComputerWatch = { conversationId: string; seeded: boolean; sequence: number; engaged: boolean };

export function createAgentComputerWatch(): AgentComputerWatch {
  return { conversationId: '', seeded: false, sequence: 0, engaged: false };
}

/**
 * Whether the viewed conversation's agent started using the computer (a
 * screen session started, or its first use waits for the host's
 * confirmation) after it became the viewed one. Like `takeNewAgentBrowserTab`,
 * the first runtime seen and updates that did not advance the applied
 * sequence only record it. Ported from the desktop's
 * `takeNewAgentComputerSession` (`session/agentBrowserTabs.ts`).
 */
export function takeNewAgentComputerSession(
  watch: AgentComputerWatch,
  conversationId: string,
  runtime: Pick<ConversationRuntime, 'desktopComputer' | 'appliedSequence'> | undefined,
): boolean {
  if (watch.conversationId !== conversationId) {
    watch.conversationId = conversationId;
    watch.seeded = false;
    watch.sequence = 0;
    watch.engaged = false;
  }
  if (!conversationId || !runtime) return false;
  const seeding = !watch.seeded || runtime.appliedSequence <= watch.sequence;
  const engaged = runtime.desktopComputer.active || runtime.desktopComputer.awaitingHost === true;
  const started = engaged && !watch.engaged;
  watch.seeded = true;
  watch.sequence = Math.max(watch.sequence, runtime.appliedSequence);
  watch.engaged = engaged;
  return started && !seeding;
}

/** The recording the viewed conversation's agent camera was last seen on (`''` when none). */
export type AgentCameraWatch = { conversationId: string; seeded: boolean; sequence: number; sessionId: string };

export function createAgentCameraWatch(): AgentCameraWatch {
  return { conversationId: '', seeded: false, sequence: 0, sessionId: '' };
}

/**
 * Whether the viewed conversation's agent started recording a camera (a new
 * `desktop.camera.session`) after it became the viewed one. Like
 * `takeNewAgentComputerSession`, the first runtime seen and updates that did
 * not advance the applied sequence only record it. The desktop shows the
 * camera above the composer only, so this follows its Computer Use rule.
 */
export function takeNewAgentCameraSession(
  watch: AgentCameraWatch,
  conversationId: string,
  runtime: Pick<ConversationRuntime, 'desktopCamera' | 'appliedSequence'> | undefined,
): boolean {
  if (watch.conversationId !== conversationId) {
    watch.conversationId = conversationId;
    watch.seeded = false;
    watch.sequence = 0;
    watch.sessionId = '';
  }
  if (!conversationId || !runtime) return false;
  const seeding = !watch.seeded || runtime.appliedSequence <= watch.sequence;
  const sessionId = runtime.desktopCamera.active ? runtime.desktopCamera.sessionId ?? '' : '';
  const started = sessionId !== '' && sessionId !== watch.sessionId;
  watch.seeded = true;
  watch.sequence = Math.max(watch.sequence, runtime.appliedSequence);
  watch.sessionId = sessionId;
  return started && !seeding;
}
