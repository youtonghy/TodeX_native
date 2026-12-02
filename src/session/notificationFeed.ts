import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

// The in-app notification history (the header's bell), ported from the
// desktop's `session/notificationFeed.ts`: app notices (every `notify`
// toast) and conversation alerts (a finished or failed turn, a request
// waiting for the user) raised while the conversation was not on screen.
// Kept per device so it survives a restart, except entries about private
// conversations, which stay in memory. An entry about a conversation is
// stored without its title and text (reply excerpts, the command an approval
// asks about): those are history content, end-to-end encrypted, and must
// not sit in plain text on the device.

export type FeedStatus = 'neutral' | 'information' | 'success' | 'error';

export type FeedItem = {
  id: string;
  /** `conversation`: a conversation alert (opens it); `system`: app notices. */
  kind: 'conversation' | 'system';
  status: FeedStatus;
  title: string;
  description: string;
  at: number;
  read: boolean;
  backendId?: string;
  conversationId?: string;
  /** About a private conversation: shown while the app runs, never stored. */
  ephemeral?: boolean;
  /** Read back from storage without its title and description (it is about
   * a conversation): the view names the conversation instead. */
  restored?: true;
};

export type FeedEntry = Omit<FeedItem, 'id' | 'at' | 'read' | 'restored'>;

const KEY = 'notify.feed.v1';
/** Entries kept, newest first (the desktop's limit). */
export const FEED_LIMIT = 50;
/** An identical unread entry within this long is not repeated. */
const DUPLICATE_MS = 60_000;

const STATUSES: ReadonlySet<string> = new Set(['neutral', 'information', 'success', 'error']);

/** What is stored of an entry: conversation entries lose their content. */
function stored(item: FeedItem): FeedItem {
  return item.conversationId ? { ...item, title: '', description: '', restored: true } : item;
}

function parseItem(value: unknown): FeedItem | null {
  if (!value || typeof value !== 'object') return null;
  const item = Object.fromEntries(Object.entries(value));
  if (typeof item.id !== 'string' || typeof item.at !== 'number' || typeof item.status !== 'string' || !STATUSES.has(item.status)) return null;
  if (item.kind !== 'conversation' && item.kind !== 'system') return null;
  if (item.ephemeral === true) return null;
  const status = item.status === 'information' || item.status === 'success' || item.status === 'error' ? item.status : 'neutral';
  const parsed: FeedItem = {
    id: item.id,
    kind: item.kind,
    status,
    title: typeof item.title === 'string' ? item.title : '',
    description: typeof item.description === 'string' ? item.description : '',
    at: item.at,
    read: item.read === true,
    ...(typeof item.backendId === 'string' ? { backendId: item.backendId } : {}),
    ...(typeof item.conversationId === 'string' ? { conversationId: item.conversationId } : {}),
  };
  return stored(parsed);
}

export class NotificationFeed {
  /** Newest first. */
  readonly items: Store<readonly FeedItem[]> = createStore<readonly FeedItem[]>([]);
  private counter = 0;
  private loaded: Promise<void> | null = null;

  constructor(private readonly kv: KeyValueStore = keyValueStore, private readonly now: () => number = Date.now) {}

  /** Reads the stored history; entries added before it arrived stay in front. */
  hydrate(): Promise<void> {
    this.loaded ??= this.kv.getJson(KEY).catch(() => null).then((value) => {
      const saved = Array.isArray(value) ? value.map(parseItem).filter((item): item is FeedItem => item !== null) : [];
      if (!saved.length) return;
      this.items.set((current) => {
        const ids = new Set(current.map((item) => item.id));
        return [...current, ...saved.filter((item) => !ids.has(item.id))].slice(0, FEED_LIMIT);
      });
    });
    return this.loaded;
  }

  /** Adds an entry in front; an identical unread one within a minute is not repeated. */
  add(entry: FeedEntry): void {
    const now = this.now();
    const items = this.items.get();
    const duplicate = items.some((item) => !item.read && now - item.at < DUPLICATE_MS
      && item.title === entry.title && item.description === entry.description
      && item.conversationId === entry.conversationId && item.backendId === entry.backendId);
    if (duplicate) return;
    this.counter += 1;
    this.commit([{ ...entry, id: `${now.toString(36)}-${this.counter}`, at: now, read: false }, ...items]);
  }

  markRead(id: string): void {
    const items = this.items.get();
    if (!items.some((item) => item.id === id && !item.read)) return;
    this.commit(items.map((item) => (item.id === id ? { ...item, read: true } : item)));
  }

  markAllRead(): void {
    const items = this.items.get();
    if (!items.some((item) => !item.read)) return;
    this.commit(items.map((item) => (item.read ? item : { ...item, read: true })));
  }

  /**
   * Drops a backend's conversation entries whose conversation is gone: the
   * backend's list no longer holds it (deleted, or a private conversation
   * cleared with its daemon), as the desktop's `forgetConversationNotifications`.
   */
  forgetMissing(backendId: string, present: ReadonlySet<string>): void {
    const items = this.items.get();
    const gone = (item: FeedItem) => item.backendId === backendId && item.conversationId !== undefined && !present.has(item.conversationId);
    if (!items.some(gone)) return;
    this.commit(items.filter((item) => !gone(item)));
  }

  /** Drops a deleted conversation's entries at once, without waiting for the next full list. */
  forgetConversation(backendId: string, conversationId: string): void {
    const items = this.items.get();
    const gone = (item: FeedItem) => item.backendId === backendId && item.conversationId === conversationId;
    if (!items.some(gone)) return;
    this.commit(items.filter((item) => !gone(item)));
  }

  private commit(next: readonly FeedItem[]): void {
    const items = next.slice(0, FEED_LIMIT);
    this.items.set(items);
    // The feed still works for this run when saving fails.
    void this.kv.setJson(KEY, items.filter((item) => !item.ephemeral).map(stored)).catch(() => undefined);
  }
}

/** The app's notification history. */
export const notificationFeed = new NotificationFeed();
