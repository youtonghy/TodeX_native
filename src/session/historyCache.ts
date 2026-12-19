import type { HistoryWrappedKeyJson } from '@todex/protocol/historyCrypto';
import {
  isHistoryEncryptedPayload,
  type HistoryWireEvent,
  type HistoryWrapsBatchFetcher,
  type HistoryWrapsFetcher,
} from '@todex/protocol/historyEncryption';
import type { KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

// The phone's history cache, ported from the desktop's `historyCache.ts`
// (TodeX_backend docs/history-encryption.md allows it): the newest events of
// recently opened conversations kept on this device exactly as the backend
// sent them, end-to-end ciphertext, plus the wrapped keys addressed to this
// device. Reading it needs the device's history seed from the keychain, so it
// protects no less than the backend's own data directory. A conversation
// opens from it at once and then catches up from the journal, after checking
// that the journal still has the same event where the cache ends.
//
// Files (`HistoryCacheFiles`), per backend and this device's recipient id so
// a re-keyed device never reads entries it cannot decrypt:
//   <backend>/<rid>/tails/<conversation>.json  newest contiguous events and the frames they reference
//   <backend>/<rid>/wraps/<conversation>.json  wrapped keys, by kid
//   index.json                                 every tail's range, size and last use (for eviction)
// Ids are hex-encoded into path segments. The conversation list is cached
// separately (`ConversationList`, `<backend>/list.json`).

/** Events kept per conversation: one lazy history window (the desktop's). */
export const HISTORY_CACHE_TAIL_EVENTS = 300;
/** Half the desktop's limits: a phone has less room. */
export const HISTORY_CACHE_MAX_CONVERSATIONS = 50;
export const HISTORY_CACHE_MAX_BYTES = 100 * 1024 * 1024;
/** A changed tail is written once it has been quiet this long. */
export const HISTORY_CACHE_FLUSH_DELAY_MS = 5_000;
/** A cached tail this far behind the journal is not worth replaying forward (the desktop's `REOPEN_GAP_EVENTS`). */
export const HISTORY_CACHE_REOPEN_GAP = 2_000;
/** Maximum clean in-memory tail buffers retained in JS RAM at once (older flushed tails stay on disk). */
const MAX_RAM_BUFFERS = 8;
const FORMAT = 1;
const SETTINGS_KEY = 'historyCache.v1';
const INDEX_PATH = 'index.json';

/** Text files under the cache's directory (platform/historyCacheStore.ts; memory in tests). */
export type HistoryCacheFiles = {
  read: (path: string) => Promise<string | null>;
  write: (path: string, text: string) => Promise<void>;
  /** Removes a file, or a directory with everything in it. */
  remove: (path: string) => Promise<void>;
};

export type HistoryTailMeta = {
  backendId: string;
  rid: string;
  conversationId: string;
  firstSequence: number;
  lastSequence: number;
  usedAt: number;
  bytes: number;
};

export type HistoryCacheStatus = { enabled: boolean; conversations: number; bytes: number };

/** A cached tail ready to decrypt: ascending, contiguous sequences. */
export type CachedHistoryTail = { events: HistoryWireEvent[]; frames: Record<string, unknown> };

type Buffer = {
  backendId: string;
  conversationId: string;
  events: Map<number, HistoryWireEvent>;
  frames: Record<string, unknown>;
  dirty: boolean;
  touchedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
};

const hex = (text: string) => Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('');
const backendDir = (backendId: string) => hex(backendId);
const ridDir = (backendId: string, rid: string) => `${backendDir(backendId)}/${hex(rid)}`;
const tailPath = (backendId: string, rid: string, conversationId: string) => `${ridDir(backendId, rid)}/tails/${hex(conversationId)}.json`;
const wrapsPath = (backendId: string, rid: string, conversationId: string) => `${ridDir(backendId, rid)}/wraps/${hex(conversationId)}.json`;
export const listPath = (backendId: string) => `${backendDir(backendId)}/list.json`;
const bufferKey = (backendId: string, conversationId: string) => `${backendId}\u0000${conversationId}`;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

const sequenceOf = (event: HistoryWireEvent) => (typeof event.sequence === 'number' && Number.isInteger(event.sequence) && event.sequence > 0 ? event.sequence : 0);

/**
 * The cached copy of a wire event: the full-detail ciphertext is dropped when
 * a summary one exists, since cached history opens at summary detail like any
 * lazily loaded window (rows hydrate in full on expand). The desktop's.
 */
function cachedEvent(event: HistoryWireEvent): HistoryWireEvent {
  const payload = record(event.payload);
  const enc = record(payload?.$enc);
  if (!payload || !enc || typeof enc.s !== 'string' || enc.f === undefined) return event;
  const { f: _full, ...summaryOnly } = enc;
  return { ...event, payload: { ...payload, $enc: summaryOnly } };
}

function frameIdsOf(event: HistoryWireEvent): string[] {
  const ref = record(record(record(event.payload)?.$enc)?.fr);
  return ref ? Object.values(ref).filter((value): value is string => typeof value === 'string') : [];
}

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function parseMeta(value: unknown): HistoryTailMeta | null {
  const item = record(value);
  if (!item) return null;
  const { backendId, rid, conversationId, firstSequence, lastSequence, usedAt, bytes } = item;
  if (typeof backendId !== 'string' || typeof rid !== 'string' || typeof conversationId !== 'string') return null;
  if (typeof firstSequence !== 'number' || typeof lastSequence !== 'number' || typeof usedAt !== 'number' || typeof bytes !== 'number') return null;
  return { backendId, rid, conversationId, firstSequence, lastSequence, usedAt, bytes };
}

function parseWrapsFile(value: unknown): Record<string, HistoryWrappedKeyJson> {
  const wraps: Record<string, HistoryWrappedKeyJson> = {};
  for (const [kid, entry] of Object.entries(record(value) ?? {})) {
    const wrap = record(entry);
    if (wrap && typeof wrap.rid === 'string' && typeof wrap.kemCt === 'string' && typeof wrap.wrapped === 'string') {
      wraps[kid] = { rid: wrap.rid, kemCt: wrap.kemCt, wrapped: wrap.wrapped };
    }
  }
  return wraps;
}

export class HistoryTailCache {
  /** The switch in Settings → history cache, and the stored size. */
  readonly status: Store<HistoryCacheStatus> = createStore<HistoryCacheStatus>({ enabled: true, conversations: 0, bytes: 0 });
  private readonly buffers = new Map<string, Buffer>();
  /** Conversations that delivered plaintext (legacy history) or are private (RAM-only): never cached. */
  private readonly plaintext = new Set<string>();
  /** Conversations with wraps files on disk (`backendId -> Set<conversationId>`), including title-only wraps with no tail. */
  private readonly wrapRefs = new Map<string, Set<string>>();
  private index: HistoryTailMeta[] | null = null;
  private loading: Promise<void> | null = null;
  /** Writes run one at a time: the index is rewritten by each. */
  private writes: Promise<void> = Promise.resolve();
  private recipientFor: (backendId: string) => Promise<string | undefined> = async () => undefined;

  constructor(
    private readonly files: HistoryCacheFiles,
    private readonly settings: KeyValueStore,
    private readonly now: () => number = Date.now,
    private readonly maxConversations = HISTORY_CACHE_MAX_CONVERSATIONS,
    private readonly maxBytes = HISTORY_CACHE_MAX_BYTES,
  ) {}

  private get loaded(): Promise<void> {
    this.loading ??= (async () => {
      const stored = record(await this.settings.getJson(SETTINGS_KEY).catch(() => null));
      const index = record(parseJson(await this.files.read(INDEX_PATH).catch(() => null)));
      this.index = index?.v === FORMAT && Array.isArray(index.tails) ? index.tails.flatMap((item) => parseMeta(item) ?? []) : [];
      if (index?.v === FORMAT) {
        const wrapsByBackend = record(index.wraps);
        if (wrapsByBackend) {
          for (const [backendId, ids] of Object.entries(wrapsByBackend)) {
            if (!Array.isArray(ids)) continue;
            const set = new Set<string>();
            for (const id of ids) if (typeof id === 'string' && id) set.add(id);
            if (set.size) this.wrapRefs.set(backendId, set);
          }
        }
      }
      this.publish(stored?.enabled !== false);
    })();
    return this.loading;
  }

  private publish(enabled = this.status.get().enabled): void {
    const tails = this.index ?? [];
    this.status.set({ enabled, conversations: tails.length, bytes: tails.reduce((sum, meta) => sum + meta.bytes, 0) });
  }

  private get enabled(): boolean {
    return this.status.get().enabled;
  }

  /** This device's history recipient id per backend; tails are kept under it. */
  setRecipientResolver(resolve: (backendId: string) => Promise<string | undefined>): void {
    this.recipientFor = resolve;
  }

  /** Reads the switch and the stored size (Settings shows both). */
  async load(): Promise<void> {
    await this.loaded;
  }

  async setEnabled(enabled: boolean): Promise<void> {
    await this.loaded;
    await this.settings.setJson(SETTINGS_KEY, { enabled });
    this.publish(enabled);
    if (!enabled) await this.clearAll();
  }

  /**
   * Records wire events of a conversation. Without `start`, only a
   * conversation already being captured (opened, or read from the cache) is
   * extended, so a tail always begins with a full history window, unless the
   * events start the journal (a conversation created here).
   */
  capture(backendId: string, conversationId: string, events: readonly HistoryWireEvent[], frames: unknown, options: { start?: boolean } = {}): void {
    if (!this.enabled || !backendId || !conversationId || !events.length) return;
    const key = bufferKey(backendId, conversationId);
    if (this.plaintext.has(key)) return;
    if (events.some((event) => !isHistoryEncryptedPayload(event.payload))) {
      // Plaintext never reaches the disk.
      this.exclude(backendId, conversationId);
      return;
    }
    let buffer = this.buffers.get(key);
    if (!buffer) {
      if (!options.start && !events.some((event) => sequenceOf(event) === 1)) return;
      buffer = this.createBuffer(key, backendId, conversationId);
    }
    for (const event of events) {
      const sequence = sequenceOf(event);
      if (sequence) buffer.events.set(sequence, cachedEvent(event));
    }
    const pageFrames = record(frames);
    if (pageFrames) Object.assign(buffer.frames, pageFrames);
    this.keepContiguousTail(buffer);
    buffer.dirty = true;
    buffer.touchedAt = this.now();
    this.schedule(key, buffer);
  }

  private trimCleanBuffers(keepKey?: string): void {
    if (this.buffers.size <= MAX_RAM_BUFFERS) return;
    const clean = [...this.buffers.entries()]
      .filter(([key, buf]) => key !== keepKey && !buf.dirty && !buf.timer)
      .sort((a, b) => a[1].touchedAt - b[1].touchedAt);
    while (this.buffers.size > MAX_RAM_BUFFERS && clean.length) {
      const oldest = clean.shift();
      if (oldest) this.dropBuffer(oldest[0]);
    }
  }

  private createBuffer(key: string, backendId: string, conversationId: string): Buffer {
    this.trimCleanBuffers(key);
    if (this.buffers.size >= this.maxConversations) {
      const oldest = [...this.buffers.entries()].sort((a, b) => a[1].touchedAt - b[1].touchedAt)[0];
      if (oldest) {
        const [oldestKey] = oldest;
        void this.flush(oldestKey).finally(() => this.dropBuffer(oldestKey));
      }
    }
    const buffer: Buffer = { backendId, conversationId, events: new Map(), frames: {}, dirty: false, touchedAt: this.now(), timer: null };
    this.buffers.set(key, buffer);
    return buffer;
  }

  /** Keeps the newest run of consecutive sequences, at most one window. */
  private keepContiguousTail(buffer: Buffer): void {
    if (!buffer.events.size) return;
    const newest = Math.max(...buffer.events.keys());
    let oldest = newest;
    while (newest - oldest + 1 < HISTORY_CACHE_TAIL_EVENTS && buffer.events.has(oldest - 1)) oldest -= 1;
    for (const sequence of buffer.events.keys()) if (sequence < oldest) buffer.events.delete(sequence);
  }

  private schedule(key: string, buffer: Buffer): void {
    if (buffer.timer) clearTimeout(buffer.timer);
    buffer.timer = setTimeout(() => {
      buffer.timer = null;
      void this.flush(key);
    }, HISTORY_CACHE_FLUSH_DELAY_MS);
  }

  private dropBuffer(key: string): void {
    const buffer = this.buffers.get(key);
    if (buffer?.timer) clearTimeout(buffer.timer);
    this.buffers.delete(key);
  }

  /** Writes every changed tail now (the app leaves the foreground). */
  async flushAll(): Promise<void> {
    await Promise.all([...this.buffers.keys()].map((key) => this.flush(key)));
  }

  private serial(work: () => Promise<void>): Promise<void> {
    const run = this.writes.then(work, work);
    this.writes = run.catch(() => undefined);
    return run;
  }

  private async flush(key: string): Promise<void> {
    const buffer = this.buffers.get(key);
    if (!buffer?.dirty) return;
    if (buffer.timer) {
      clearTimeout(buffer.timer);
      buffer.timer = null;
    }
    await this.loaded;
    const rid = await this.recipientFor(buffer.backendId).catch(() => undefined);
    if (!this.enabled || !rid || !buffer.events.size) return;
    buffer.dirty = false;
    const events = [...buffer.events.entries()].sort((a, b) => a[0] - b[0]).map(([, event]) => event);
    const referenced = new Set(events.flatMap(frameIdsOf));
    const frames: Record<string, unknown> = {};
    for (const id of referenced) if (id in buffer.frames) frames[id] = buffer.frames[id];
    buffer.frames = frames;
    const text = JSON.stringify({ v: FORMAT, events, frames });
    const meta: HistoryTailMeta = {
      backendId: buffer.backendId, rid, conversationId: buffer.conversationId,
      firstSequence: sequenceOf(events[0]), lastSequence: sequenceOf(events[events.length - 1]),
      usedAt: this.now(), bytes: text.length,
    };
    try {
      await this.serial(async () => {
        await this.files.write(tailPath(meta.backendId, rid, meta.conversationId), text);
        this.setMeta(meta);
        await this.enforceQuota();
        await this.saveIndex();
      });
      this.trimCleanBuffers();
    } catch {
      // Tried again with the next change; the cache only ever saves work.
      buffer.dirty = true;
    }
  }

  private setMeta(meta: HistoryTailMeta): void {
    const rest = (this.index ?? []).filter((item) => !(item.backendId === meta.backendId && item.rid === meta.rid && item.conversationId === meta.conversationId));
    this.index = [...rest, meta];
  }

  private async saveIndex(): Promise<void> {
    const wraps: Record<string, string[]> = {};
    for (const [backendId, ids] of this.wrapRefs) {
      if (ids.size) wraps[backendId] = [...ids];
    }
    await this.files.write(INDEX_PATH, JSON.stringify({ v: FORMAT, tails: this.index ?? [], ...(Object.keys(wraps).length ? { wraps } : {}) }));
    this.publish();
  }

  private async enforceQuota(): Promise<void> {
    const metas = [...(this.index ?? [])].sort((a, b) => b.usedAt - a.usedAt);
    let bytes = 0;
    const kept: HistoryTailMeta[] = [];
    for (const [index, meta] of metas.entries()) {
      bytes += meta.bytes;
      if (index >= this.maxConversations || bytes > this.maxBytes) {
        await this.files.remove(tailPath(meta.backendId, meta.rid, meta.conversationId));
        await this.files.remove(wrapsPath(meta.backendId, meta.rid, meta.conversationId));
      } else {
        kept.push(meta);
      }
    }
    this.index = kept;
  }

  /**
   * The cached tail of a conversation, which also becomes its capture buffer
   * so later events extend it. `null` when nothing usable is stored or the
   * cache cannot be read.
   */
  async read(backendId: string, conversationId: string): Promise<CachedHistoryTail | null> {
    await this.loaded;
    const rid = await this.recipientFor(backendId).catch(() => undefined);
    const key = bufferKey(backendId, conversationId);
    if (!this.enabled || !rid || this.plaintext.has(key)) return null;
    try {
      const stored = record(parseJson(await this.files.read(tailPath(backendId, rid, conversationId))));
      if (stored?.v !== FORMAT || !Array.isArray(stored.events)) return null;
      const events: HistoryWireEvent[] = [];
      for (const event of stored.events) {
        const item = record(event);
        if (item) events.push(item);
      }
      const frames = record(stored.frames) ?? {};
      if (!events.length) return null;
      const first = sequenceOf(events[0]);
      const last = sequenceOf(events[events.length - 1]);
      if (!first || last - first + 1 !== events.length) return null;
      const buffer = this.buffers.get(key) ?? this.createBuffer(key, backendId, conversationId);
      for (const event of events) {
        const sequence = sequenceOf(event);
        if (sequence && !buffer.events.has(sequence)) buffer.events.set(sequence, event);
      }
      buffer.frames = { ...frames, ...buffer.frames };
      this.keepContiguousTail(buffer);
      const meta = (this.index ?? []).find((item) => item.backendId === backendId && item.rid === rid && item.conversationId === conversationId);
      if (meta) this.setMeta({ ...meta, usedAt: this.now() });
      return { events, frames };
    } catch {
      return null;
    }
  }

  /** A private or plaintext conversation: nothing of it is ever stored, and anything captured before it was known goes. */
  exclude(backendId: string, conversationId: string): void {
    if (!backendId || !conversationId) return;
    const key = bufferKey(backendId, conversationId);
    if (this.plaintext.has(key)) return;
    this.plaintext.add(key);
    this.dropBuffer(key);
    void this.forgetConversation(backendId, conversationId);
  }

  /** Drops a conversation's tail after it disagreed with the journal. */
  async discard(backendId: string, conversationId: string): Promise<void> {
    await this.forgetConversation(backendId, conversationId);
  }

  /** A deleted conversation: its tail and wraps go. */
  async forgetConversation(backendId: string, conversationId: string): Promise<void> {
    this.dropBuffer(bufferKey(backendId, conversationId));
    await this.loaded;
    const rids = new Set((this.index ?? []).filter((meta) => meta.backendId === backendId).map((meta) => meta.rid));
    const rid = await this.recipientFor(backendId).catch(() => undefined);
    if (rid) rids.add(rid);
    try {
      await this.serial(async () => {
        for (const item of rids) {
          await this.files.remove(tailPath(backendId, item, conversationId));
          await this.files.remove(wrapsPath(backendId, item, conversationId));
        }
        this.index = (this.index ?? []).filter((meta) => !(meta.backendId === backendId && meta.conversationId === conversationId));
        this.wrapRefs.get(backendId)?.delete(conversationId);
        await this.saveIndex();
      });
    } catch {
      // The next write or wipe tries again.
    }
  }

  /** Keeps only conversations the backend still lists. */
  async retainConversations(backendId: string, conversationIds: ReadonlySet<string>): Promise<void> {
    await this.loaded;
    const gone = new Set<string>();
    for (const meta of this.index ?? []) {
      if (meta.backendId === backendId && !conversationIds.has(meta.conversationId)) gone.add(meta.conversationId);
    }
    for (const conversationId of this.wrapRefs.get(backendId) ?? []) {
      if (!conversationIds.has(conversationId)) gone.add(conversationId);
    }
    for (const conversationId of gone) await this.forgetConversation(backendId, conversationId);
  }

  /** This device was revoked on the backend, re-keyed, or the backend was removed: everything cached for it goes. */
  async forgetBackend(backendId: string): Promise<void> {
    for (const [key, buffer] of [...this.buffers]) if (buffer.backendId === backendId) this.dropBuffer(key);
    this.wrapRefs.delete(backendId);
    await this.loaded;
    try {
      await this.serial(async () => {
        await this.files.remove(backendDir(backendId));
        this.index = (this.index ?? []).filter((meta) => meta.backendId !== backendId);
        await this.saveIndex();
      });
    } catch {
      // The next wipe tries again.
    }
  }

  async clearAll(): Promise<void> {
    for (const key of [...this.buffers.keys()]) this.dropBuffer(key);
    await this.loaded;
    await this.serial(async () => {
      const backends = new Set((this.index ?? []).map((meta) => meta.backendId));
      for (const backendId of backends) await this.files.remove(backendDir(backendId));
      for (const backendId of this.knownBackends) await this.files.remove(backendDir(backendId));
      this.wrapRefs.clear();
      this.index = [];
      await this.saveIndex();
    });
  }

  /** Backends with a cached list (cleared with everything else). */
  private readonly knownBackends = new Set<string>();

  /** The conversation list cached for a backend (`ConversationList`), or `null`. */
  async readList(backendId: string): Promise<unknown> {
    await this.loaded;
    if (!this.enabled) return null;
    this.knownBackends.add(backendId);
    return parseJson(await this.files.read(listPath(backendId)).catch(() => null));
  }

  async writeList(backendId: string, value: unknown): Promise<void> {
    await this.loaded;
    if (!this.enabled) return;
    this.knownBackends.add(backendId);
    await this.serial(() => this.files.write(listPath(backendId), JSON.stringify(value))).catch(() => undefined);
  }

  /**
   * Wraps the device's wrap fetcher: wraps already stored answer without a
   * round trip (and offline); fetched ones are stored for the next time.
   */
  wrapsFetcher(backendId: string, fetch: HistoryWrapsFetcher): HistoryWrapsFetcher {
    return async (request) => {
      await this.loaded;
      if (!this.enabled) return fetch(request);
      const path = wrapsPath(backendId, request.rid, request.conversationId);
      const stored = parseWrapsFile(parseJson(await this.files.read(path).catch(() => null)));
      const result: Record<string, HistoryWrappedKeyJson> = {};
      const missing: string[] = [];
      for (const kid of request.kids) {
        const wrap = stored[kid];
        if (wrap) result[kid] = wrap;
        else missing.push(kid);
      }
      if (!missing.length) return result;
      const fetched = await fetch({ ...request, kids: missing });
      Object.assign(result, fetched);
      if (this.enabled && Object.keys(fetched).length && !this.plaintext.has(bufferKey(backendId, request.conversationId))) {
        let refs = this.wrapRefs.get(backendId);
        if (!refs) this.wrapRefs.set(backendId, refs = new Set());
        refs.add(request.conversationId);
        void this.serial(async () => {
          // Read again inside the queue: another fetch may have added some.
          const current = parseWrapsFile(parseJson(await this.files.read(path).catch(() => null)));
          await this.files.write(path, JSON.stringify({ ...current, ...fetched }));
        }).catch(() => undefined);
      }
      return result;
    };
  }

  /**
   * Batch counterpart to `wrapsFetcher` for `history.keys.wrapsBatch`: reads
   * cached wrap files in parallel, fetches only missing `(conversationId, kid)`
   * pairs in one call, and persists newly fetched wraps.
   */
  wrapsBatchFetcher(backendId: string, fetchBatch: HistoryWrapsBatchFetcher): HistoryWrapsBatchFetcher {
    return async ({ items, rid }) => {
      await this.loaded;
      if (!this.enabled) return fetchBatch({ items, rid });
      const result: Record<string, Record<string, HistoryWrappedKeyJson>> = {};
      const missing: { conversationId: string; kids: string[] }[] = [];
      const cachedFiles = await Promise.all(
        items.map((item) => this.files.read(wrapsPath(backendId, rid, item.conversationId)).catch(() => null)),
      );
      items.forEach((item, index) => {
        const stored = parseWrapsFile(parseJson(cachedFiles[index]));
        const found: Record<string, HistoryWrappedKeyJson> = {};
        const need: string[] = [];
        for (const kid of item.kids) {
          if (stored[kid]) found[kid] = stored[kid];
          else need.push(kid);
        }
        if (Object.keys(found).length) result[item.conversationId] = found;
        if (need.length) missing.push({ conversationId: item.conversationId, kids: need });
      });
      if (!missing.length) return result;
      const fetched = await fetchBatch({ items: missing, rid });
      const toWrite: { conversationId: string; wraps: Record<string, HistoryWrappedKeyJson> }[] = [];
      for (const [conversationId, wraps] of Object.entries(fetched)) {
        if (!Object.keys(wraps).length) continue;
        result[conversationId] = { ...(result[conversationId] ?? {}), ...wraps };
        if (this.enabled && !this.plaintext.has(bufferKey(backendId, conversationId))) {
          let refs = this.wrapRefs.get(backendId);
          if (!refs) this.wrapRefs.set(backendId, refs = new Set());
          refs.add(conversationId);
          toWrite.push({ conversationId, wraps });
        }
      }
      if (toWrite.length) {
        void this.serial(async () => {
          for (const entry of toWrite) {
            const path = wrapsPath(backendId, rid, entry.conversationId);
            const current = parseWrapsFile(parseJson(await this.files.read(path).catch(() => null)));
            await this.files.write(path, JSON.stringify({ ...current, ...entry.wraps }));
          }
          await this.saveIndex();
        }).catch(() => undefined);
      }
      return result;
    };
  }
}
