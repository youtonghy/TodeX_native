import { AppState } from 'react-native';
import { scheduleAnimationFrame, type FrameScheduler } from '@todex/protocol/frameBatch';
import {
  CONVERSATION_LIST_UPDATED,
  normalizeConversationEvent,
  parseConversationListUpdate,
  type ConversationManifest,
} from '@todex/protocol/v2';
import { CONVERSATION_READ_EVENT, ReadReporter, conversationReadFrame, parseConversationReadPosition, readSequenceOf } from '@todex/protocol/readPositions';
import { parseWorkspaceSyncResponse, type WorkspaceRecord } from '@todex/protocol/todex';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import type { HistoryDecryptor } from '@todex/protocol/historyEncryption';
import type { HistoryTailCache } from './historyCache';
import type { HistoryLinks, UnlockListener } from './historyKeys';
import type { LinkHandle } from './link';
import type { AppStateSource } from './links';
import { createStore, type Store } from './store';
import { workspaceDisplayName } from './workspaces';
import { normalizeBackendLabelColor } from './backends';
import { PERF_PROBE, perfMark } from '../dev/jsBlockProbe';

/** The built-in workspace for conversations started without one (one per backend, as on the desktop). */
export const NONE_WORKSPACE_ID = 'none';

export type ConversationStatus = 'idle' | 'running' | 'waiting_permission' | 'interrupted' | 'failed';

export type ConversationItem = {
  backendId: string;
  id: string;
  workspaceId: string;
  /** Decrypted title; '' when it has none, null while locked (no key yet). */
  title: string | null;
  provider: string;
  status: ConversationStatus;
  lastSequence: number;
  createdAt: number;
  updatedAt: number;
  legacyPlaintext: boolean;
  /** RAM-only on the backend: nothing about it is persisted here. */
  ephemeral: boolean;
  /**
   * The backend's read position, shared by all of the user's devices
   * (manifest `readSequence`, moved by `conversation.read`); absent on
   * backends without `readSync` and on conversations nobody read since.
   */
  readSequence?: number;
  manifest: ConversationManifest;
};

export type WorkspaceItem = {
  backendId: string;
  id: string;
  name: string;
  path: string;
  sortOrder: number;
  createdAt: number;
  /** The synced record (icon, ring style, group and tags as the desktop set them); null for "None". */
  record: WorkspaceRecord | null;
};

export type BackendConversations = {
  workspaces: WorkspaceItem[];
  conversations: ConversationItem[];
  loading: boolean;
  /** Why the last refresh failed ('' when it did not). */
  error: string;
  /** When the backend last answered; 0 before that, while a cached list shows (`fromCache`). */
  loadedAt: number;
  /** The list read from the local cache at start, shown until the backend answers. */
  fromCache?: boolean;
};

const EMPTY: BackendConversations = { workspaces: [], conversations: [], loading: false, error: '', loadedAt: 0 };
/**
 * Live events move statuses at once; the refresh catches what no event
 * announces (conversations made elsewhere, renames). It runs when a link
 * opens, when the app returns to the foreground and then once a minute: each
 * one is two sealed requests and a whole manifest list to read on the JS
 * thread.
 */
const REFRESH_INTERVAL_MS = 60_000;
/** Relaxed fallback poll when the backend pushes `conversation.list.updated` (`listEvents: 1`). */
const REFRESH_WITH_EVENTS_INTERVAL_MS = 300_000;
/** Debounce window folding bursts of `conversation.list.updated` into one conditional refresh. */
const LIST_EVENT_REFRESH_MS = 300;
/** Changes that move no status (a newer sequence or time, a read position) wait this long, so a streamed reply updates the list a few times a second rather than every frame. */
const SLOW_UPDATE_MS = 400;
/** Lets touches and frames in between titles: each one is a key unwrap in plain JavaScript. */
const yieldTurn = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** What the list needs of the local cache (session/historyCache.ts). */
export type ConversationListCache = Pick<HistoryTailCache, 'readList' | 'writeList' | 'retainConversations' | 'forgetConversation' | 'exclude'>;

const LIST_FORMAT = 1;

/** A cached manifest as written by `ConversationList.saveList` (the backend's own JSON). */
function isManifest(value: unknown): value is ConversationManifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.id === 'string' && typeof item.provider === 'string' && typeof item.status === 'string'
    && typeof item.lastSequence === 'number' && typeof item.createdAt === 'string' && typeof item.updatedAt === 'string';
}

export type ConversationListOptions = {
  /**
   * Decrypt a title only once something shows it (`wantTitles`) rather than
   * every title of every list: most rows sit folded away, and each title
   * costs a key fetch and an unwrap.
   */
  lazyTitles?: boolean;
  /** Waits between titles (tests pass one that resolves at once). */
  yieldTurn?: () => Promise<void>;
  /**
   * The local cache: the list shows from it at start, before the backend
   * answers, and conversations the backend no longer lists leave it.
   */
  cache?: ConversationListCache;
};
const PINS_KEY = 'conversations.pins.v1';
const LABEL_COLORS_KEY = 'conversations.labelColors.v1';
const SEEN_KEY = 'conversations.seen.v1';
/** Read positions move with every event of the open conversation; they are written at most this often. */
const SEEN_SAVE_DELAY_MS = 1_000;

const statusOf = (value: string): ConversationStatus =>
  value === 'running' || value === 'waiting_permission' || value === 'interrupted' || value === 'failed' ? value : 'idle';

const time = (value: string | undefined): number => {
  const parsed = Date.parse(value ?? '');
  return Number.isFinite(parsed) ? parsed : 0;
};

/** Live events move the status before the next refresh confirms it. */
function statusAfterEvent(type: string, current: ConversationStatus): ConversationStatus {
  if (type === 'turn.started') return 'running';
  if (type === 'permission.requested') return 'waiting_permission';
  if (type === 'permission.resolved') return current === 'waiting_permission' ? 'running' : current;
  if (type === 'turn.completed' || type === 'turn.cancelled') return 'idle';
  if (type === 'turn.failed') return 'failed';
  if (type === 'turn.interrupted' || type === 'conversation.interrupted') return 'interrupted';
  return current;
}

export const conversationKey = (backendId: string, conversationId: string) => `${backendId}:${conversationId}`;

export type ConversationBadge = 'working' | 'issue' | 'unread' | null;

/**
 * The list's status dot, given this device's read position: working beats an issue beats unread.
 * As the desktop's `getConversationStatus`, an issue is an attention marker for a `failed` status
 * (its `/error|failed/` test, which `interrupted` from a daemon restart or a paused workflow does
 * not match) that clears once the conversation was read past the failure. The read position is
 * the later of this device's and the backend's shared one (`readSequence`, any device's), so a
 * reply read elsewhere stops waiting here too. Without a shared position (an older backend, or a
 * conversation nobody read or wrote to since read sync) only this device's counts, and a
 * conversation never opened here gets no marker: one read on another device would otherwise stay
 * flagged on the phone (failures are still notified as they happen).
 */
export function badgeAt(item: ConversationItem, seenSequence: number | undefined): ConversationBadge {
  if (item.status === 'running' || item.status === 'waiting_permission') return 'working';
  const read = item.readSequence === undefined ? seenSequence : Math.max(item.readSequence, seenSequence ?? -1);
  if (read === undefined || item.lastSequence <= read) return null;
  return item.status === 'failed' ? 'issue' : 'unread';
}

/** The list's status dot: working beats an issue beats unread. */
export function conversationBadge(item: ConversationItem, seen: Record<string, number>): ConversationBadge {
  return badgeAt(item, seen[conversationKey(item.backendId, item.id)]);
}

/** Workspaces of one backend in list order: "None" first, then the desktop's sidebar order (`sortOrder`, creation, id). */
export function orderedWorkspaces(data: BackendConversations): WorkspaceItem[] {
  return [...data.workspaces].sort((a, b) => Number(b.id === NONE_WORKSPACE_ID) - Number(a.id === NONE_WORKSPACE_ID)
    || a.sortOrder - b.sortOrder || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** Archived and child conversations stay out of the list. */
export const listedConversation = (item: ConversationItem) => !item.manifest.archivedAt && !item.manifest.parentConversationId;

/** Sorts listed conversations in place: pinned first, then most recent. */
export function sortConversations(items: ConversationItem[], pins: ReadonlySet<string>): ConversationItem[] {
  const pinned = new Set(pins.size ? items.filter((item) => pins.has(conversationKey(item.backendId, item.id))) : []);
  return items.sort((a, b) => Number(pinned.has(b)) - Number(pinned.has(a)) || (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
}

/** A workspace's visible conversations: no archived or child ones; pinned first, then most recent. */
export function workspaceConversations(data: BackendConversations, workspaceId: string, pins: ReadonlySet<string>): ConversationItem[] {
  return sortConversations(data.conversations.filter((item) => item.workspaceId === workspaceId && listedConversation(item)), pins);
}

function sameStringList(a?: readonly string[], b?: readonly string[]): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function sameManifest(a: ConversationManifest, b: ConversationManifest): boolean {
  if (a === b) return true;
  return a.id === b.id
    && a.provider === b.provider
    && a.status === b.status
    && a.lastSequence === b.lastSequence
    && a.createdAt === b.createdAt
    && a.updatedAt === b.updatedAt
    && a.title === b.title
    && a.workspace === b.workspace
    && a.workspaceId === b.workspaceId
    && a.scratchWorkspace === b.scratchWorkspace
    && a.archivedAt === b.archivedAt
    && a.parentConversationId === b.parentConversationId
    && a.legacyPlaintext === b.legacyPlaintext
    && a.ephemeral === b.ephemeral
    && a.readSequence === b.readSequence
    && a.titleEnc?.kid === b.titleEnc?.kid
    && a.titleEnc?.ct === b.titleEnc?.ct
    && a.schedule?.at === b.schedule?.at
    && a.schedule?.interrupted === b.schedule?.interrupted
    && a.agentPreset?.id === b.agentPreset?.id
    && a.agentPreset?.name === b.agentPreset?.name;
}

function sameWorkspaceRecord(a: WorkspaceRecord | null, b: WorkspaceRecord | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.id === b.id
    && a.name === b.name
    && a.path === b.path
    && a.sortOrder === b.sortOrder
    && a.createdAt === b.createdAt
    && a.updatedAt === b.updatedAt
    && a.icon === b.icon
    && a.iconColor === b.iconColor
    && a.ringStyle === b.ringStyle
    && a.groupId === b.groupId
    && a.groupName === b.groupName
    && a.pathMissing === b.pathMissing
    && sameStringList(a.tags, b.tags)
    && sameStringList(a.groupTags, b.groupTags);
}

function sameConversation(a: ConversationItem, b: ConversationItem): boolean {
  return a.workspaceId === b.workspaceId && a.title === b.title && a.provider === b.provider && a.status === b.status
    && a.lastSequence === b.lastSequence && a.createdAt === b.createdAt && a.updatedAt === b.updatedAt
    && a.legacyPlaintext === b.legacyPlaintext && a.ephemeral === b.ephemeral && a.readSequence === b.readSequence
    && sameManifest(a.manifest, b.manifest);
}

function sameWorkspace(a: WorkspaceItem, b: WorkspaceItem): boolean {
  return a.name === b.name && a.path === b.path && a.sortOrder === b.sortOrder && a.createdAt === b.createdAt && sameWorkspaceRecord(a.record, b.record);
}

/**
 * `next` with every entry equal to its previous version (same id) replaced by
 * that version, or `previous` itself when nothing changed: a refresh that
 * brings nothing new leaves the list, and every row reading it, untouched.
 */
function shareEntries<T extends { id: string }>(previous: T[], next: T[], same: (a: T, b: T) => boolean): T[] {
  const byId = new Map(previous.map((entry) => [entry.id, entry]));
  let changed = next.length !== previous.length;
  const shared = next.map((entry, index) => {
    const old = byId.get(entry.id);
    const kept = old && same(old, entry) ? old : entry;
    if (kept !== previous[index]) changed = true;
    return kept;
  });
  return changed ? shared : previous;
}

type PendingPatch = {
  status?: ConversationStatus;
  lastSequence?: number;
  updatedAt?: number;
  readSequence?: number;
  title?: string | null;
  hasTitle?: boolean;
};

const conversationIndexCache = new WeakMap<ConversationItem[], Map<string, ConversationItem>>();
function conversationMapOf(items: ConversationItem[]): Map<string, ConversationItem> {
  let map = conversationIndexCache.get(items);
  if (!map) {
    map = new Map();
    for (const item of items) map.set(item.id, item);
    conversationIndexCache.set(items, map);
  }
  return map;
}

/**
 * Workspaces and conversation manifests per backend, refreshed when a link
 * opens, when the app returns to the foreground and once a minute while the
 * link stays open; titles are decrypted through the history keys (with
 * `lazyTitles`, only those something shows). Live conversation events move a
 * conversation's status at once. Pins and read positions are per device and
 * never kept for private conversations.
 *
 * Live events, decrypted titles and read positions arrive in bursts (every
 * streamed delta, every title of a fresh list), so they are applied together:
 * status changes once per frame, as the desktop's `frameBatch` coalesces
 * realtime events, and changes that move no status (a newer sequence, a read
 * position) within `SLOW_UPDATE_MS`. A refresh keeps every unchanged entry,
 * so rows that read one do not render again. Read positions are written to
 * storage at most once a second, and at once when the app leaves the
 * foreground.
 */
export class ConversationList {
  readonly byBackend: Store<Record<string, BackendConversations>> = createStore<Record<string, BackendConversations>>({});
  readonly pins: Store<string[]> = createStore<string[]>([]);
  /** Label colours by `conversationKey`, per device (the desktop keeps `labelColor` on its local conversation record). */
  readonly labelColors: Store<Record<string, string>> = createStore<Record<string, string>>({});
  readonly seen: Store<Record<string, number>> = createStore<Record<string, number>>({});
  /**
   * Titles with the ciphertext they came from: a new ciphertext (renamed
   * elsewhere) decrypts again. `null` is a title this device has no key for;
   * it is tried again when keys arrive (`onUnlocked`), not on every refresh.
   */
  private readonly titles = new Map<string, { ct: string; title: string | null }>();
  /** Titles being decrypted now, so a second request does not decrypt them twice. */
  private readonly decrypting = new Set<string>();
  /** With lazy titles: the conversations whose titles something shows, per backend (`all` for every one). */
  private readonly wanted = new Map<string, Set<string> | 'all'>();
  /** Temporary search/picker full-title decrypt demand (`backendId -> refcount`); cancels when back to 0 instead of latching `'all'`. */
  private readonly searchDemand = new Map<string, number>();
  private readonly wantedSoon = new Set<string>();
  private readonly timers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly listEventTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly etags = new Map<string, { workspaces?: string; conversations?: string }>();
  private readonly inflight = new Map<string, Promise<void>>();
  /** Flat pending patches per backend and conversation, avoiding nested closure stacks on bursts. */
  private pending = new Map<string, Map<string, PendingPatch>>();
  /** Read positions waiting for the next frame. */
  private pendingSeen: Record<string, number> | null = null;
  private cancelFrame: (() => void) | null = null;
  private cancelSlow: (() => void) | null = null;
  private seenSaveTimer: ReturnType<typeof setTimeout> | null = null;
  /** Per backend with `readSync`: sends this device's read positions (`conversation.read`). */
  private readonly readers = new Map<string, ReadReporter>();

  constructor(
    private readonly links: HistoryLinks,
    private readonly history: {
      decryptor: (backendId: string) => Promise<Pick<HistoryDecryptor, 'decryptTitle'> & Partial<Pick<HistoryDecryptor, 'prefetchConversationKeys'>>>;
      onUnlocked: (listener: UnlockListener) => () => void;
    },
    private readonly kv: KeyValueStore = keyValueStore,
    private readonly schedule: FrameScheduler = scheduleAnimationFrame,
    private readonly options: ConversationListOptions = {},
  ) {}

  attach(appState: AppStateSource = AppState): () => void {
    void this.kv.getJson(PINS_KEY).then((value) => {
      if (Array.isArray(value)) this.pins.set(value.filter((key): key is string => typeof key === 'string'));
    });
    void this.kv.getJson(LABEL_COLORS_KEY).then((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const colors = Object.entries(value).flatMap(([key, color]) => {
        const normalized = normalizeBackendLabelColor(color);
        return normalized ? [[key, normalized] as const] : [];
      });
      // A colour set before the saved ones loaded wins.
      this.labelColors.set((current) => ({ ...Object.fromEntries(colors), ...current }));
    });
    void this.kv.getJson(SEEN_KEY).then((value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entries = Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number');
        this.seen.set(Object.fromEntries(entries));
      }
    });
    const stopLinks = this.links.listen({
      onOpen: (link) => {
        this.etags.delete(link.id);
        void this.refresh(link.id);
        this.startTimer(link);
      },
      onClose: (link) => {
        this.stopTimer(link.id);
        this.clearListEventTimer(link.id);
        this.etags.delete(link.id);
        this.readers.get(link.id)?.dispose();
        this.readers.delete(link.id);
      },
      onMessage: (link, message) => {
        if (message.type === 'conversation.event') this.applyEvent(link.id, message.payload);
        else if (message.type === CONVERSATION_READ_EVENT) this.applyRead(link.id, message.payload);
        else if (message.type === CONVERSATION_LIST_UPDATED) this.applyListUpdated(link.id, message.payload);
      },
    });
    const stopUnlock = this.history.onUnlocked((backendId, conversationIds) => {
      // Only re-decrypt locked titles of the affected conversations instead of issuing a full HTTP refresh.
      const allowed = conversationIds ? new Set(conversationIds) : null;
      let cleared = false;
      for (const [key, entry] of [...this.titles]) {
        if (!key.startsWith(`${backendId}:`) || entry.title !== null) continue;
        const id = key.slice(backendId.length + 1);
        if (allowed && !allowed.has(id)) continue;
        this.titles.delete(key);
        cleared = true;
      }
      if (cleared || this.data(backendId).conversations.some((item) => item.manifest.titleEnc && item.title === null)) {
        void this.decryptTitles(backendId, this.data(backendId).conversations);
      }
    });
    // The app may be killed once it leaves the foreground: keep the latest read positions.
    const appStateSubscription = appState.addEventListener('change', (state) => {
      if (state !== 'active') this.persist();
      // Defer one turn so `LinkManager.onActive()` can drop links silent > 90 s
      // before we seal list requests onto a dead socket; reconnected links refresh in `onOpen`.
      else setTimeout(() => {
        for (const backendId of this.timers.keys()) {
          if (this.links.link(backendId)?.status.get().phase === 'open') void this.refresh(backendId);
        }
      }, 0);
    });
    return () => {
      stopLinks();
      stopUnlock();
      appStateSubscription.remove();
      for (const id of [...this.timers.keys()]) this.stopTimer(id);
      for (const id of [...this.listEventTimers.keys()]) this.clearListEventTimer(id);
      for (const reader of this.readers.values()) reader.dispose();
      this.readers.clear();
      this.persist();
    };
  }

  /** Applies the changes waiting for the next frame now: one list update and one read-position update at most. */
  flush(): void {
    this.cancelFrame?.();
    this.cancelFrame = null;
    this.cancelSlow?.();
    this.cancelSlow = null;
    const pending = this.pending;
    if (pending.size) {
      this.pending = new Map();
      this.byBackend.set((state) => {
        let next = state;
        for (const [backendId, changes] of pending) {
          const data = state[backendId];
          if (!data) continue;
          let changed = false;
          const conversations = data.conversations.map((entry) => {
            const patch = changes.get(entry.id);
            if (!patch) return entry;
            const status = patch.status ?? entry.status;
            const lastSequence = patch.lastSequence !== undefined ? Math.max(entry.lastSequence, patch.lastSequence) : entry.lastSequence;
            const updatedAt = patch.updatedAt !== undefined ? Math.max(entry.updatedAt, patch.updatedAt) : entry.updatedAt;
            const readSequence = patch.readSequence !== undefined
              ? Math.max(entry.readSequence ?? -1, patch.readSequence)
              : entry.readSequence;
            const title = patch.hasTitle ? patch.title ?? null : entry.title;
            if (status === entry.status && lastSequence === entry.lastSequence && updatedAt === entry.updatedAt
              && readSequence === entry.readSequence && title === entry.title) {
              return entry;
            }
            changed = true;
            return {
              ...entry,
              status,
              lastSequence,
              updatedAt,
              ...(readSequence !== undefined ? { readSequence } : {}),
              title,
            };
          });
          if (changed) next = { ...next, [backendId]: { ...data, conversations } };
        }
        return next;
      });
    }
    const seen = this.pendingSeen;
    if (seen) {
      this.pendingSeen = null;
      const before = this.seen.get();
      this.seen.set((current) => {
        const moved = Object.entries(seen).filter(([key, sequence]) => (current[key] ?? -1) < sequence);
        return moved.length ? { ...current, ...Object.fromEntries(moved) } : current;
      });
      if (this.seen.get() !== before) this.saveSeenSoon();
    }
  }

  data(backendId: string): BackendConversations {
    return this.byBackend.get()[backendId] ?? EMPTY;
  }

  find(backendId: string, conversationId: string): ConversationItem | undefined {
    return conversationMapOf(this.data(backendId).conversations).get(conversationId);
  }

  /**
   * Shows each backend's cached list until its backend answers (titles stay
   * ciphertext there and decrypt like any other, from cached keys offline).
   */
  async restore(backendIds: readonly string[]): Promise<void> {
    const cache = this.options.cache;
    if (!cache) return;
    const restored: { backendId: string; workspaces: WorkspaceItem[]; conversations: ConversationItem[] }[] = [];
    await Promise.all(backendIds.map(async (backendId) => {
      const stored = await cache.readList(backendId).catch(() => null);
      const applying = performance.now();
      if (!stored || typeof stored !== 'object' || !('v' in stored) || stored.v !== LIST_FORMAT) return;
      const records = 'workspaces' in stored ? parseWorkspaceSyncResponse({ workspaces: stored.workspaces }) : [];
      const manifests = 'conversations' in stored && Array.isArray(stored.conversations) ? stored.conversations.filter(isManifest) : [];
      // The backend answered first: its list stands.
      if (this.data(backendId).loadedAt || !manifests.length) return;
      const workspaces = [
        { backendId, id: NONE_WORKSPACE_ID, name: '', path: '', sortOrder: -1, createdAt: 0, record: null },
        ...records.map((record) => this.toWorkspace(backendId, record)),
      ];
      const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
      const conversations = manifests.map((manifest) => this.toItem(backendId, manifest, workspaceIds));
      restored.push({ backendId, workspaces, conversations });
      perfMark(`list restore ${conversations.length}`, applying);
    }));
    if (!restored.length) return;
    this.flush();
    this.byBackend.set((state) => {
      let next = state;
      for (const entry of restored) {
        const current = next[entry.backendId] ?? EMPTY;
        if (current.loadedAt) continue;
        next = { ...next, [entry.backendId]: { ...current, workspaces: entry.workspaces, conversations: entry.conversations, fromCache: true } };
      }
      return next;
    });
    for (const entry of restored) {
      if (this.hasWanted(entry.backendId)) void this.decryptTitles(entry.backendId, entry.conversations);
    }
  }

  /** Keeps the backend's answer for the next start: no private conversations, no plaintext titles. */
  private saveList(backendId: string, records: readonly WorkspaceRecord[], manifests: readonly ConversationManifest[]): void {
    const cache = this.options.cache;
    if (!cache) return;
    const conversations = manifests.filter((manifest) => !manifest.ephemeral).map(({ title: _title, ...manifest }) => manifest);
    void cache.writeList(backendId, { v: LIST_FORMAT, workspaces: records, conversations });
    void cache.retainConversations(backendId, new Set(manifests.map((manifest) => manifest.id)));
    for (const manifest of manifests) if (manifest.ephemeral) cache.exclude(backendId, manifest.id);
  }

  /** Reloads one backend's workspaces and conversations (one load at a time). */
  refresh(backendId: string): Promise<void> {
    const running = this.inflight.get(backendId);
    if (running) return running;
    const run = this.load(backendId).finally(() => this.inflight.delete(backendId));
    this.inflight.set(backendId, run);
    return run;
  }

  /** Replaces one conversation after a change the backend answered with its manifest. */
  upsert(backendId: string, manifest: ConversationManifest): void {
    const item = this.toItem(backendId, manifest, new Set(this.data(backendId).workspaces.map((workspace) => workspace.id)));
    this.patch(backendId, (data) => ({
      ...data,
      conversations: data.conversations.some((entry) => entry.id === item.id)
        ? data.conversations.map((entry) => (entry.id === item.id ? item : entry))
        : [item, ...data.conversations],
    }));
    void this.decryptTitles(backendId, [item]);
  }

  remove(backendId: string, conversationId: string): void {
    this.removeMany(backendId, [conversationId]);
  }

  /** Removes a batch of conversations and persists `seen`/pins/colors once. */
  removeMany(backendId: string, conversationIds: readonly string[]): void {
    if (!conversationIds.length) return;
    const dropIds = new Set(conversationIds);
    this.etags.delete(backendId);
    this.patch(backendId, (data) => ({ ...data, conversations: data.conversations.filter((entry) => !dropIds.has(entry.id)) }));
    const dropKeys = new Set(conversationIds.map((id) => conversationKey(backendId, id)));
    for (const id of dropIds) {
      this.titles.delete(conversationKey(backendId, id));
      void this.options.cache?.forgetConversation(backendId, id);
    }
    const pins = this.pins.get();
    const nextPins = pins.filter((entry) => !dropKeys.has(entry));
    if (nextPins.length !== pins.length) {
      this.pins.set(nextPins);
      void this.kv.setJson(PINS_KEY, nextPins);
    }
    const colors = this.labelColors.get();
    if ([...dropKeys].some((key) => key in colors)) {
      const nextColors = Object.fromEntries(Object.entries(colors).filter(([key]) => !dropKeys.has(key)));
      this.labelColors.set(nextColors);
      void this.kv.setJson(LABEL_COLORS_KEY, nextColors);
    }
    const seen = this.seen.get();
    if ([...dropKeys].some((key) => key in seen)) {
      const nextSeen = Object.fromEntries(Object.entries(seen).filter(([key]) => !dropKeys.has(key)));
      this.seen.set(nextSeen);
      this.saveSeen();
    }
  }

  /** Remembers a title the user just set (the backend stores it encrypted). */
  rememberTitle(backendId: string, conversationId: string, title: string): void {
    const ct = this.find(backendId, conversationId)?.manifest.titleEnc?.ct ?? '';
    this.titles.set(conversationKey(backendId, conversationId), { ct, title });
    this.patch(backendId, (data) => ({
      ...data,
      conversations: data.conversations.map((entry) => (entry.id === conversationId ? { ...entry, title } : entry)),
    }));
  }

  togglePin(backendId: string, conversationId: string): void {
    if (this.find(backendId, conversationId)?.ephemeral) return;
    const key = conversationKey(backendId, conversationId);
    const pins = this.pins.get();
    const next = pins.includes(key) ? pins.filter((entry) => entry !== key) : [...pins, key];
    this.pins.set(next);
    void this.kv.setJson(PINS_KEY, next);
  }

  /** Sets or clears (`undefined`) a conversation's label colour on this device. */
  setLabelColor(backendId: string, conversationId: string, color: string | undefined): void {
    const key = conversationKey(backendId, conversationId);
    const { [key]: _previous, ...rest } = this.labelColors.get();
    const normalized = normalizeBackendLabelColor(color);
    const next = normalized ? { ...rest, [key]: normalized } : rest;
    this.labelColors.set(next);
    void this.kv.setJson(LABEL_COLORS_KEY, next);
  }

  /** The conversation was read up to its latest event (applied with the next frame). */
  markSeen(backendId: string, conversationId: string, sequence: number): void {
    const item = this.find(backendId, conversationId);
    if (!item || item.ephemeral) return;
    const key = conversationKey(backendId, conversationId);
    this.reader(backendId)?.mark(conversationId, sequence);
    if ((this.pendingSeen?.[key] ?? this.seen.get()[key] ?? -1) >= sequence) return;
    this.pendingSeen = { ...this.pendingSeen, [key]: sequence };
    this.scheduleSlow();
  }

  /**
   * The reporter of a backend that shares read positions (`readSync` in its
   * version), created on first use; undefined for older backends, which
   * keep read positions on each device.
   */
  private reader(backendId: string): ReadReporter | undefined {
    const existing = this.readers.get(backendId);
    if (existing) return existing;
    const link = this.links.link(backendId);
    if (!link || link.status.get().version?.readSync !== 1) return undefined;
    const reader = new ReadReporter({
      send: (conversationId, sequence) => {
        const frame = conversationReadFrame(conversationId, sequence);
        return link.request(frame.type, frame.payload);
      },
      // A failed send is not retried on its own: the next read sends again,
      // and this device's own position still clears the marker here.
      onError: (error) => console.warn('[conversations] read position not sent', error instanceof Error ? error.message : error),
    });
    for (const item of this.data(backendId).conversations) reader.learn(item.id, item.readSequence);
    this.readers.set(backendId, reader);
    return reader;
  }

  /** Another device (or a send) moved a conversation's shared read position. */
  private applyRead(backendId: string, payload: unknown): void {
    const position = parseConversationReadPosition(payload);
    if (!position) return;
    this.readers.get(backendId)?.learn(position.conversationId, position.readSequence);
    this.queuePatch(backendId, position.conversationId, { readSequence: position.readSequence });
  }

  /** Global server push announcing a conversation list mutation (created, updated, deleted, status, scheduled). */
  private applyListUpdated(backendId: string, payload: unknown): void {
    const update = parseConversationListUpdate(payload);
    if (!update) return;
    if (update.conversationId && update.status) {
      const status = statusOf(update.status);
      const updatedAt = time(update.updatedAt);
      const existing = this.find(backendId, update.conversationId);
      if (existing) {
        this.queuePatch(backendId, update.conversationId, {
          status,
          ...(updatedAt ? { updatedAt } : {}),
        });
      }
    }
    const currentEtags = this.etags.get(backendId);
    if (currentEtags) delete currentEtags.conversations;
    this.scheduleListEventRefresh(backendId);
  }

  private scheduleListEventRefresh(backendId: string): void {
    if (this.listEventTimers.has(backendId)) return;
    const timer = setTimeout(() => {
      this.listEventTimers.delete(backendId);
      if (this.links.link(backendId)?.status.get().phase === 'open') void this.refresh(backendId);
    }, LIST_EVENT_REFRESH_MS);
    this.listEventTimers.set(backendId, timer);
  }

  private clearListEventTimer(backendId: string): void {
    const timer = this.listEventTimers.get(backendId);
    if (timer) clearTimeout(timer);
    this.listEventTimers.delete(backendId);
  }

  /**
   * Acquires temporary full-title decryption demand (e.g., while a search box
   * is active). Releasing it cancels remaining unstarted decrypts instead of
   * permanently latching `'all'`.
   */
  retainSearchTitles(backendId: string): () => void {
    if (!this.options.lazyTitles) return () => {};
    this.searchDemand.set(backendId, (this.searchDemand.get(backendId) ?? 0) + 1);
    this.scheduleWantedDecrypt(backendId);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.searchDemand.get(backendId) ?? 1) - 1;
      if (next <= 0) this.searchDemand.delete(backendId);
      else this.searchDemand.set(backendId, next);
    };
  }

  /**
   * Something shows these conversations' titles (every one of the backend's
   * without `ids`): decrypt those not known yet. Requests made in one turn
   * are served together. Without lazy titles every title is decrypted anyway.
   */
  wantTitles(backendId: string, ids?: readonly string[]): void {
    if (!this.options.lazyTitles) return;
    const wanted = this.wanted.get(backendId);
    if (wanted !== 'all') {
      if (!ids) this.wanted.set(backendId, 'all');
      else {
        const set = wanted ?? new Set<string>();
        let added = false;
        for (const id of ids) {
          if (!set.has(id)) {
            set.add(id);
            added = true;
          }
        }
        this.wanted.set(backendId, set);
        if (!added) return;
      }
    }
    this.scheduleWantedDecrypt(backendId);
  }

  private scheduleWantedDecrypt(backendId: string): void {
    if (this.wantedSoon.has(backendId)) return;
    this.wantedSoon.add(backendId);
    void Promise.resolve().then(() => {
      this.wantedSoon.delete(backendId);
      return this.decryptTitles(backendId, this.data(backendId).conversations);
    });
  }

  private hasWanted(backendId: string): boolean {
    if (!this.options.lazyTitles) return true;
    return (this.searchDemand.get(backendId) ?? 0) > 0 || this.wanted.has(backendId);
  }

  private isWanted(backendId: string, item: ConversationItem): boolean {
    if (!this.options.lazyTitles) return true;
    const wanted = this.wanted.get(backendId);
    if (wanted === 'all') return listedConversation(item);
    if (wanted?.has(item.id)) return true;
    if ((this.searchDemand.get(backendId) ?? 0) > 0) return listedConversation(item);
    return false;
  }

  private async load(backendId: string): Promise<void> {
    const link = this.links.link(backendId);
    const api = link?.api();
    if (!link || !api || link.status.get().phase !== 'open') return;
    const previous = this.data(backendId);
    // Only the first load shows progress; later ones change nothing until their answer differs.
    if (!previous.loadedAt) this.patch(backendId, (data) => (data.loading ? data : { ...data, loading: true }));
    const savedEtags = previous.loadedAt > 0 ? this.etags.get(backendId) : undefined;
    try {
      const wsHeaders: Record<string, string> = { accept: 'application/json' };
      if (savedEtags?.workspaces) wsHeaders['if-none-match'] = savedEtags.workspaces;
      const conversationsReq = typeof api.listConversationsConditional === 'function'
        ? api.listConversationsConditional({ includeChildren: true, ifNoneMatch: savedEtags?.conversations })
        : api.listConversations({ includeChildren: true }).then((data) => ({ notModified: false as const, data, etag: undefined as string | undefined }));
      const [workspaceResponse, convResult] = await Promise.all([
        link.fetch({ method: 'GET', path: '/v2/workspaces', headers: wsHeaders }),
        conversationsReq,
      ]);
      const applying = performance.now();
      const wsNotModified = workspaceResponse.status === 304 && previous.loadedAt > 0;
      const convNotModified = convResult.notModified && previous.loadedAt > 0;
      const nextEtags = {
        workspaces: workspaceResponse.headers.etag || savedEtags?.workspaces,
        conversations: convResult.etag || savedEtags?.conversations,
      };
      if (nextEtags.workspaces || nextEtags.conversations) this.etags.set(backendId, nextEtags);
      if (wsNotModified && convNotModified) {
        if (previous.loading || previous.error) {
          this.patch(backendId, (data) => ({ ...data, loading: false, error: '', loadedAt: Date.now() }));
        }
        this.resetTimer(link);
        return;
      }
      const records: WorkspaceRecord[] | null = wsNotModified
        ? null
        : workspaceResponse.status >= 200 && workspaceResponse.status < 300
          ? parseWorkspaceSyncResponse(JSON.parse(new TextDecoder().decode(workspaceResponse.body)) as unknown)
          : [];
      // Live events that arrived first apply first, so the answer replaces them as before.
      this.flush();
      const latest = this.data(backendId);
      const workspaces = records === null
        ? latest.workspaces
        : shareEntries(latest.workspaces, [
          { backendId, id: NONE_WORKSPACE_ID, name: '', path: '', sortOrder: -1, createdAt: 0, record: null },
          ...records.map((record) => this.toWorkspace(backendId, record)),
        ], sameWorkspace);
      const workspaceIds = new Set(workspaces.map((workspace) => workspace.id));
      let items: ConversationItem[];
      let rawManifests: ConversationManifest[] | null = null;
      if (convNotModified) {
        items = latest.conversations;
      } else {
        const conversations = convResult.notModified ? [] : convResult.data.conversations;
        rawManifests = conversations;
        // Child conversations (Agent Calling) are not listed; the ones opened here stay.
        const listed = new Set(conversations.map((manifest) => manifest.id));
        const children = latest.conversations.filter((item) => item.manifest.parentConversationId && !listed.has(item.id));
        // A read position only moves forward: an answer older than a `conversation.read` event keeps the event's.
        const readBefore = new Map(latest.conversations.map((item) => [item.id, item.readSequence]));
        const fresh = conversations.map((manifest) => {
          const item = this.toItem(backendId, manifest, workspaceIds);
          const before = readBefore.get(item.id);
          return before !== undefined && (item.readSequence ?? -1) < before ? { ...item, readSequence: before } : item;
        });
        items = shareEntries(latest.conversations, [...fresh, ...children], sameConversation);
        // Prune cached titles of conversations that disappeared from this backend.
        const activeIds = new Set(items.map((item) => item.id));
        for (const key of [...this.titles.keys()]) {
          if (key.startsWith(`${backendId}:`) && !activeIds.has(key.slice(backendId.length + 1))) this.titles.delete(key);
        }
      }
      const reader = this.readers.get(backendId);
      if (reader) for (const item of items) reader.learn(item.id, item.readSequence);
      const sameContent = workspaces === latest.workspaces && items === latest.conversations;
      const unchanged = latest.loadedAt > 0 && !latest.loading && !latest.error && sameContent;
      if (!unchanged) {
        const wasCachedSame = latest.fromCache === true && sameContent;
        this.patch(backendId, () => ({ workspaces, conversations: items, loading: false, error: '', loadedAt: Date.now() }));
        if (!wasCachedSame) {
          const toSaveRecords = records ?? workspaces.flatMap((ws) => (ws.record ? [ws.record] : []));
          const toSaveManifests = rawManifests ?? items.map((item) => item.manifest);
          this.saveList(backendId, toSaveRecords, toSaveManifests);
        }
      }
      this.resetTimer(link);
      perfMark(`list apply ${items.length}`, applying);
      await this.decryptTitles(backendId, items);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.patch(backendId, (data) => (data.loading || data.error !== message ? { ...data, loading: false, error: message } : data));
    }
  }

  private toWorkspace(backendId: string, record: WorkspaceRecord): WorkspaceItem {
    return { backendId, id: record.id, name: workspaceDisplayName(record), path: record.path, sortOrder: record.sortOrder ?? 0, createdAt: record.createdAt, record };
  }

  private toItem(backendId: string, manifest: ConversationManifest, workspaceIds: ReadonlySet<string>): ConversationItem {
    const workspaceId = !manifest.scratchWorkspace && manifest.workspaceId && workspaceIds.has(manifest.workspaceId)
      ? manifest.workspaceId
      : NONE_WORKSPACE_ID;
    const cached = this.titles.get(conversationKey(backendId, manifest.id));
    const fresh = cached && manifest.titleEnc && cached.ct === manifest.titleEnc.ct ? cached.title : undefined;
    return {
      backendId,
      id: manifest.id,
      workspaceId,
      title: manifest.titleEnc ? (fresh === undefined ? null : fresh) : manifest.title ?? '',
      provider: manifest.provider,
      status: statusOf(manifest.status),
      lastSequence: manifest.lastSequence,
      createdAt: time(manifest.createdAt),
      updatedAt: time(manifest.updatedAt),
      legacyPlaintext: manifest.legacyPlaintext === true,
      ephemeral: manifest.ephemeral === true,
      ...(readSequenceOf(manifest.readSequence) !== undefined ? { readSequence: manifest.readSequence } : {}),
      manifest,
    };
  }

  private async decryptTitles(backendId: string, items: readonly ConversationItem[]): Promise<void> {
    const pending = items.filter((item) => {
      const key = conversationKey(backendId, item.id);
      return item.manifest.titleEnc && !this.decrypting.has(key) && this.isWanted(backendId, item)
        && this.titles.get(key)?.ct !== item.manifest.titleEnc.ct;
    });
    if (!pending.length) return;
    // Prioritize newest conversations first so visible rows resolve fastest.
    pending.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
    for (const item of pending) this.decrypting.add(conversationKey(backendId, item.id));
    const yieldTurn_ = this.options.yieldTurn ?? yieldTurn;
    try {
      // A turn first: loading the seed derives its key pair (the first use of
      // that code in a process took about 130 ms on the iOS simulator), which
      // should not join the list's restore and first render.
      await yieldTurn_();
      const decryptor = await this.history.decryptor(backendId);
      // Prefetch all needed title wraps in one batch WS call when supported,
      // yielding between X-Wing unwraps so the JS thread stays responsive.
      if (decryptor.prefetchConversationKeys && pending.length > 1) {
        const batchEntries = pending.flatMap((item) => (
          item.manifest.titleEnc ? [{ conversationId: item.id, kids: [item.manifest.titleEnc.kid] }] : []
        ));
        try {
          await decryptor.prefetchConversationKeys(batchEntries, { yieldTurn: yieldTurn_ });
        } catch {
          // Individual decryptTitle calls below still handle offline/retry.
        }
      }
      for (const item of pending) {
        if (!this.isWanted(backendId, item)) {
          this.decrypting.delete(conversationKey(backendId, item.id));
          continue;
        }
        await yieldTurn_();
        const key = conversationKey(backendId, item.id);
        const ct = item.manifest.titleEnc?.ct ?? '';
        let title: string | null = null;
        try {
          const decryptAt = performance.now();
          title = await decryptor.decryptTitle(item.id, item.manifest.titleEnc);
          // Its key's unwrap (X-Wing, plain JavaScript) the first time, for the JS block probe.
          if (PERF_PROBE && performance.now() - decryptAt >= 5) perfMark('title decrypt', decryptAt);
          // A title without a key for this device stays locked until keys arrive.
          this.titles.set(key, { ct, title });
        } catch {
          // Keys unreachable now: the next refresh tries again.
        }
        this.decrypting.delete(key);
        this.queuePatch(backendId, item.id, { title, hasTitle: true }, true);
      }
    } finally {
      for (const item of pending) this.decrypting.delete(conversationKey(backendId, item.id));
    }
    // The refresh that waited for them sees every title.
    this.flush();
  }

  private applyEvent(backendId: string, payload: unknown): void {
    // Envelope fields stay readable; only the payload inside is encrypted.
    const event = normalizeConversationEvent(payload);
    if (!event?.conversationId) return;
    const { type, sequence } = event;
    const at = time(event.time);
    // Track status across already-queued patches in the same batch window.
    const current = this.find(backendId, event.conversationId);
    const pendingStatus = this.pending.get(backendId)?.get(event.conversationId)?.status;
    const baseStatus = pendingStatus ?? current?.status;
    const nextStatus = baseStatus !== undefined ? statusAfterEvent(type, baseStatus) : undefined;
    const statusMoved = nextStatus !== undefined && nextStatus !== baseStatus;
    const slow = current !== undefined && !statusMoved;
    this.queuePatch(backendId, event.conversationId, {
      ...(statusMoved ? { status: nextStatus } : {}),
      lastSequence: sequence,
      updatedAt: at,
    }, slow);
  }

  /** Merges one conversation's pending patch without nesting closures. */
  private queuePatch(backendId: string, conversationId: string, patch: PendingPatch, slow = false): void {
    let changes = this.pending.get(backendId);
    if (!changes) {
      changes = new Map();
      this.pending.set(backendId, changes);
    }
    const earlier = changes.get(conversationId);
    if (!earlier) {
      changes.set(conversationId, patch);
    } else {
      if (patch.status !== undefined) earlier.status = patch.status;
      if (patch.lastSequence !== undefined) earlier.lastSequence = Math.max(earlier.lastSequence ?? -1, patch.lastSequence);
      if (patch.updatedAt !== undefined) earlier.updatedAt = Math.max(earlier.updatedAt ?? -1, patch.updatedAt);
      if (patch.readSequence !== undefined) earlier.readSequence = Math.max(earlier.readSequence ?? -1, patch.readSequence);
      if (patch.hasTitle) {
        earlier.hasTitle = true;
        earlier.title = patch.title;
      }
    }
    if (slow) this.scheduleSlow();
    else this.scheduleFrame();
  }

  private scheduleFrame(): void {
    this.cancelFrame ??= this.schedule(() => {
      this.cancelFrame = null;
      this.flush();
    });
  }

  /** A flush within `SLOW_UPDATE_MS`, unless one is due sooner (a frame flushes everything waiting). */
  private scheduleSlow(): void {
    if (this.cancelFrame || this.cancelSlow) return;
    const timer = setTimeout(() => {
      this.cancelSlow = null;
      this.flush();
    }, SLOW_UPDATE_MS);
    this.cancelSlow = () => clearTimeout(timer);
  }

  private saveSeenSoon(): void {
    this.seenSaveTimer ??= setTimeout(() => this.saveSeen(), SEEN_SAVE_DELAY_MS);
  }

  private saveSeen(): void {
    if (this.seenSaveTimer !== null) clearTimeout(this.seenSaveTimer);
    this.seenSaveTimer = null;
    void this.kv.setJson(SEEN_KEY, this.seen.get());
  }

  /** Applies what waits and writes read positions not saved yet. */
  private persist(): void {
    this.flush();
    if (this.seenSaveTimer !== null) this.saveSeen();
  }

  private startTimer(link: LinkHandle): void {
    this.stopTimer(link.id);
    const interval = link.status.get().version?.listEvents === 1 ? REFRESH_WITH_EVENTS_INTERVAL_MS : REFRESH_INTERVAL_MS;
    this.timers.set(link.id, setInterval(() => { void this.refresh(link.id); }, interval));
  }

  private resetTimer(link: LinkHandle): void {
    if (!this.timers.has(link.id)) return;
    this.startTimer(link);
  }

  private stopTimer(backendId: string): void {
    const timer = this.timers.get(backendId);
    if (timer) clearInterval(timer);
    this.timers.delete(backendId);
  }

  /** Changes one backend's list at once, after the changes waiting for the next frame. */
  private patch(backendId: string, update: (data: BackendConversations) => BackendConversations): void {
    this.flush();
    this.byBackend.set((state) => {
      const current = state[backendId] ?? EMPTY;
      const next = update(current);
      return next === current ? state : { ...state, [backendId]: next };
    });
  }
}
