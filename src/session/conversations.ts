import { normalizeConversationEvent, type ConversationManifest } from '@todex/protocol/v2';
import { parseWorkspaceSyncResponse, type WorkspaceRecord } from '@todex/protocol/todex';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import type { HistoryDecryptor } from '@todex/protocol/historyEncryption';
import type { HistoryLinks, UnlockListener } from './historyKeys';
import type { LinkHandle } from './link';
import { createStore, type Store } from './store';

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
  loadedAt: number;
};

const EMPTY: BackendConversations = { workspaces: [], conversations: [], loading: false, error: '', loadedAt: 0 };
const REFRESH_INTERVAL_MS = 15_000;
const TITLE_CONCURRENCY = 4;
const PINS_KEY = 'conversations.pins.v1';
const SEEN_KEY = 'conversations.seen.v1';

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

/** The list's status dot: working beats an issue beats unread. */
export function conversationBadge(item: ConversationItem, seen: Record<string, number>): 'working' | 'issue' | 'unread' | null {
  if (item.status === 'running' || item.status === 'waiting_permission') return 'working';
  if (item.status === 'failed' || item.status === 'interrupted') return 'issue';
  const seenSequence = seen[conversationKey(item.backendId, item.id)];
  return seenSequence !== undefined && item.lastSequence > seenSequence ? 'unread' : null;
}

/** Workspaces of one backend in list order: "None" first, then the desktop's sidebar order (`sortOrder`, creation, id). */
export function orderedWorkspaces(data: BackendConversations): WorkspaceItem[] {
  return [...data.workspaces].sort((a, b) => Number(b.id === NONE_WORKSPACE_ID) - Number(a.id === NONE_WORKSPACE_ID)
    || a.sortOrder - b.sortOrder || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** A workspace's visible conversations: no archived or child ones; pinned first, then most recent. */
export function workspaceConversations(data: BackendConversations, workspaceId: string, pins: ReadonlySet<string>): ConversationItem[] {
  return data.conversations
    .filter((item) => item.workspaceId === workspaceId && !item.manifest.archivedAt && !item.manifest.parentConversationId)
    .sort((a, b) => Number(pins.has(conversationKey(b.backendId, b.id))) - Number(pins.has(conversationKey(a.backendId, a.id)))
      || (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
}

/**
 * Workspaces and conversation manifests per backend, refreshed when a link
 * opens and every 15 s while it stays open; titles are decrypted through the
 * history keys. Live conversation events move a conversation's status at
 * once. Pins and read positions are per device and never kept for private
 * conversations.
 */
export class ConversationList {
  readonly byBackend: Store<Record<string, BackendConversations>> = createStore<Record<string, BackendConversations>>({});
  readonly pins: Store<string[]> = createStore<string[]>([]);
  readonly seen: Store<Record<string, number>> = createStore<Record<string, number>>({});
  /** Decrypted titles with the ciphertext they came from: a new ciphertext (renamed elsewhere) decrypts again. */
  private readonly titles = new Map<string, { ct: string; title: string | null }>();
  private readonly timers = new Map<string, ReturnType<typeof setInterval>>();
  private readonly inflight = new Map<string, Promise<void>>();

  constructor(
    private readonly links: HistoryLinks,
    private readonly history: {
      decryptor: (backendId: string) => Promise<Pick<HistoryDecryptor, 'decryptTitle'>>;
      onUnlocked: (listener: UnlockListener) => () => void;
    },
    private readonly kv: KeyValueStore = keyValueStore,
  ) {}

  attach(): () => void {
    void this.kv.getJson(PINS_KEY).then((value) => {
      if (Array.isArray(value)) this.pins.set(value.filter((key): key is string => typeof key === 'string'));
    });
    void this.kv.getJson(SEEN_KEY).then((value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const entries = Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number');
        this.seen.set(Object.fromEntries(entries));
      }
    });
    const stopLinks = this.links.listen({
      onOpen: (link) => {
        void this.refresh(link.id);
        this.startTimer(link);
      },
      onClose: (link) => this.stopTimer(link.id),
      onMessage: (link, message) => {
        if (message.type === 'conversation.event') this.applyEvent(link.id, message.payload);
      },
    });
    const stopUnlock = this.history.onUnlocked((backendId) => {
      // Titles that were locked may open now.
      for (const [key, entry] of [...this.titles]) if (key.startsWith(`${backendId}:`) && entry.title === null) this.titles.delete(key);
      void this.refresh(backendId);
    });
    return () => {
      stopLinks();
      stopUnlock();
      for (const id of [...this.timers.keys()]) this.stopTimer(id);
    };
  }

  data(backendId: string): BackendConversations {
    return this.byBackend.get()[backendId] ?? EMPTY;
  }

  find(backendId: string, conversationId: string): ConversationItem | undefined {
    return this.data(backendId).conversations.find((item) => item.id === conversationId);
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
    const item = this.toItem(backendId, manifest, this.data(backendId).workspaces);
    this.patch(backendId, (data) => ({
      ...data,
      conversations: data.conversations.some((entry) => entry.id === item.id)
        ? data.conversations.map((entry) => (entry.id === item.id ? item : entry))
        : [item, ...data.conversations],
    }));
    void this.decryptTitles(backendId, [item]);
  }

  remove(backendId: string, conversationId: string): void {
    this.patch(backendId, (data) => ({ ...data, conversations: data.conversations.filter((entry) => entry.id !== conversationId) }));
    const key = conversationKey(backendId, conversationId);
    this.titles.delete(key);
    if (this.pins.get().includes(key)) this.togglePin(backendId, conversationId);
    const { [key]: _removed, ...seen } = this.seen.get();
    this.seen.set(seen);
    void this.kv.setJson(SEEN_KEY, seen);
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

  /** The conversation was read up to its latest event. */
  markSeen(backendId: string, conversationId: string, sequence: number): void {
    const item = this.find(backendId, conversationId);
    if (!item || item.ephemeral) return;
    const key = conversationKey(backendId, conversationId);
    if ((this.seen.get()[key] ?? -1) >= sequence) return;
    const next = { ...this.seen.get(), [key]: sequence };
    this.seen.set(next);
    void this.kv.setJson(SEEN_KEY, next);
  }

  private async load(backendId: string): Promise<void> {
    const link = this.links.link(backendId);
    const api = link?.api();
    if (!link || !api || link.status.get().phase !== 'open') return;
    this.patch(backendId, (data) => ({ ...data, loading: true }));
    try {
      const [workspaceResponse, { conversations }] = await Promise.all([
        link.fetch({ method: 'GET', path: '/v2/workspaces', headers: { accept: 'application/json' } }),
        api.listConversations(),
      ]);
      const records = workspaceResponse.status >= 200 && workspaceResponse.status < 300
        ? parseWorkspaceSyncResponse(JSON.parse(new TextDecoder().decode(workspaceResponse.body)) as unknown)
        : [];
      const workspaces = [{ backendId, id: NONE_WORKSPACE_ID, name: '', path: '', sortOrder: -1, createdAt: 0, record: null }, ...records.map((record) => this.toWorkspace(backendId, record))];
      const items = conversations.map((manifest) => this.toItem(backendId, manifest, workspaces));
      this.patch(backendId, () => ({ workspaces, conversations: items, loading: false, error: '', loadedAt: Date.now() }));
      await this.decryptTitles(backendId, items);
    } catch (error) {
      this.patch(backendId, (data) => ({ ...data, loading: false, error: error instanceof Error ? error.message : String(error) }));
    }
  }

  private toWorkspace(backendId: string, record: WorkspaceRecord): WorkspaceItem {
    return { backendId, id: record.id, name: record.name, path: record.path, sortOrder: record.sortOrder ?? 0, createdAt: record.createdAt, record };
  }

  private toItem(backendId: string, manifest: ConversationManifest, workspaces: WorkspaceItem[]): ConversationItem {
    const workspaceId = !manifest.scratchWorkspace && manifest.workspaceId && workspaces.some((workspace) => workspace.id === manifest.workspaceId)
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
      manifest,
    };
  }

  private async decryptTitles(backendId: string, items: ConversationItem[]): Promise<void> {
    const pending = items.filter((item) => item.manifest.titleEnc
      && this.titles.get(conversationKey(backendId, item.id))?.ct !== item.manifest.titleEnc.ct);
    if (!pending.length) return;
    const decryptor = await this.history.decryptor(backendId);
    const queue = [...pending];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        let title: string | null = null;
        try {
          title = await decryptor.decryptTitle(item.id, item.manifest.titleEnc);
        } catch {
          // Stays locked; an unlock or the next refresh tries again.
        }
        const key = conversationKey(backendId, item.id);
        if (title !== null) this.titles.set(key, { ct: item.manifest.titleEnc?.ct ?? '', title });
        const id = item.id;
        this.patch(backendId, (data) => ({
          ...data,
          conversations: data.conversations.map((entry) => (entry.id === id ? { ...entry, title } : entry)),
        }));
      }
    };
    await Promise.all(Array.from({ length: Math.min(TITLE_CONCURRENCY, queue.length) }, worker));
  }

  private applyEvent(backendId: string, payload: unknown): void {
    // Envelope fields stay readable; only the payload inside is encrypted.
    const event = normalizeConversationEvent(payload);
    if (!event?.conversationId) return;
    this.patch(backendId, (data) => ({
      ...data,
      conversations: data.conversations.map((entry) => (entry.id === event.conversationId
        ? {
          ...entry,
          status: statusAfterEvent(event.type, entry.status),
          lastSequence: Math.max(entry.lastSequence, event.sequence),
          updatedAt: Math.max(entry.updatedAt, time(event.time)),
        }
        : entry)),
    }));
  }

  private startTimer(link: LinkHandle): void {
    this.stopTimer(link.id);
    this.timers.set(link.id, setInterval(() => { void this.refresh(link.id); }, REFRESH_INTERVAL_MS));
  }

  private stopTimer(backendId: string): void {
    const timer = this.timers.get(backendId);
    if (timer) clearInterval(timer);
    this.timers.delete(backendId);
  }

  private patch(backendId: string, update: (data: BackendConversations) => BackendConversations): void {
    this.byBackend.set((state) => ({ ...state, [backendId]: update(state[backendId] ?? EMPTY) }));
  }
}
