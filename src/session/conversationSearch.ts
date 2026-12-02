import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import type { TimelineEntry } from '@todex/protocol/mobileParity';
import { createStore, type Store } from './store';

/**
 * The conversation list's search over message text, as the desktop's
 * sidebar search (`session/conversationSearch.ts`, `AppSidebar`'s
 * `searchConversations` call) matches the prompts and replies it holds.
 *
 * Privacy: decrypted text never reaches the disk. The index lives in memory
 * for this run only, fed by the chats open here (`openChatSessions`), whose
 * runtimes already hold the decrypted timeline; it never decrypts anything
 * itself, so cached ciphertext tails of conversations not opened in this run
 * are not searched. Private conversations are never indexed.
 */

/** A one-line excerpt around a match: `text.slice(start, start + length)` is the matched part. */
export type SearchSnippet = { text: string; start: number; length: number };

/** The desktop's excerpt: 8 characters before the match, 64 in all. */
const SNIPPET_BEFORE = 8;
const SNIPPET_LENGTH = 64;

/** Collapses whitespace runs, so an excerpt reads as one line. */
const compact = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * One line of `text` around the first occurrence of `needle` (already
 * lowercased and trimmed), with ellipses where it was cut (the desktop's
 * `searchSnippet`, with the match's position kept for highlighting).
 * `lower` is `text` lowercased, when the caller already has it.
 */
export function searchSnippet(text: string, needle: string, lower?: string): SearchSnippet | null {
  if (!needle) return null;
  const line = lower === undefined ? compact(text) : text;
  const folded = lower ?? line.toLowerCase();
  const index = folded.indexOf(needle);
  // Lowercasing changed the length (a rare letter): the position would not line up.
  if (index < 0 || folded.length !== line.length) return null;
  const start = Math.max(0, index - SNIPPET_BEFORE);
  const end = Math.min(line.length, start + SNIPPET_LENGTH);
  const before = start > 0 ? '…' : '';
  return {
    text: `${before}${line.slice(start, end)}${end < line.length ? '…' : ''}`,
    start: before.length + index - start,
    length: Math.min(needle.length, end - index),
  };
}

/** Whether two excerpts read the same. */
export const sameSnippet = (left: SearchSnippet | undefined, right: SearchSnippet | undefined) =>
  left === right || (left !== undefined && right !== undefined && left.text === right.text && left.start === right.start && left.length === right.length);

/**
 * Whether a timeline row is a message the search covers: the user's prompts
 * and the agent's replies, not tool steps or notices (the desktop's filter
 * over its timeline). Rows still summarized (`detailStub`) or unreadable
 * (`detailLocked`) carry no text.
 */
export function isSearchableMessage(entry: TimelineEntry): boolean {
  if (!entry.subtitle || entry.detailStub || entry.detailLocked) return false;
  return entry.kind === 'outgoing'
    || (entry.kind === 'incoming' && (!entry.category || entry.category === 'assistant_final' || entry.category === 'assistant_progress'));
}

type IndexedText = { text: string; lower: string };

type Indexed = { texts: readonly IndexedText[] };

/** A chat as the index follows it: `ChatSession`'s backend and state. */
export type SearchSource = {
  backendId: string;
  state: Pick<Store<{ conversationId: string; runtime: ConversationRuntime | null }>, 'get' | 'subscribe'>;
};

export type ConversationTextIndexDeps = {
  /** The chats open now (`openChatSessions`). */
  sessions: Pick<Store<readonly SearchSource[]>, 'get' | 'subscribe'>;
  /**
   * Whether a conversation must stay out of the index: private, or not (yet)
   * known to be anything else.
   */
  excluded: (backendId: string, conversationId: string) => boolean;
  /** Runs `run` after `ms` (tests drive it); returns a cancel function. */
  schedule?: (run: () => void, ms: number) => () => void;
  /** Conversations kept, least recently updated dropped first. */
  maxConversations?: number;
  /** Characters kept per conversation, newest messages first. */
  maxChars?: number;
};

/** How long a changed chat waits before its text is read again: a streamed reply changes the runtime every frame. */
const FLUSH_MS = 800;
const MAX_CONVERSATIONS = 50;
const MAX_CHARS = 60_000;

const key = (backendId: string, conversationId: string) => `${backendId}:${conversationId}`;

const defaultSchedule = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

/**
 * Message text of the conversations opened in this run, in memory only (see
 * the module comment). Chats are read again a moment after they change, off
 * the render path; `version` moves when the indexed text did, so a search
 * on screen matches again.
 */
export class ConversationTextIndex {
  /** Moves whenever the indexed text changed. */
  readonly version: Store<number> = createStore(0);
  private readonly entries = new Map<string, Indexed>();
  /** Runtimes changed since the last read, by conversation. */
  private readonly pending = new Map<string, { backendId: string; conversationId: string; runtime: ConversationRuntime }>();
  /** Text read from a timeline row, kept per row object: the runtime keeps unchanged rows. */
  private readonly rowText = new WeakMap<TimelineEntry, IndexedText>();
  private cancelFlush: (() => void) | null = null;
  private readonly schedule: (run: () => void, ms: number) => () => void;
  private readonly maxConversations: number;
  private readonly maxChars: number;

  constructor(private readonly deps: ConversationTextIndexDeps) {
    this.schedule = deps.schedule ?? defaultSchedule;
    this.maxConversations = deps.maxConversations ?? MAX_CONVERSATIONS;
    this.maxChars = deps.maxChars ?? MAX_CHARS;
  }

  /** Follows the open chats; returns a stop function. */
  attach(): () => void {
    const watched = new Map<SearchSource, () => void>();
    const sync = () => {
      const sessions = new Set(this.deps.sessions.get());
      for (const [session, stop] of watched) {
        if (sessions.has(session)) continue;
        stop();
        watched.delete(session);
      }
      for (const session of sessions) {
        if (watched.has(session)) continue;
        let runtime: ConversationRuntime | null = null;
        const changed = () => {
          const state = session.state.get();
          if (state.runtime === runtime) return;
          runtime = state.runtime;
          if (runtime && state.conversationId) this.markChanged(session.backendId, state.conversationId, runtime);
        };
        watched.set(session, session.state.subscribe(changed));
        changed();
      }
    };
    const stopSessions = this.deps.sessions.subscribe(sync);
    sync();
    return () => {
      stopSessions();
      for (const stop of watched.values()) stop();
      watched.clear();
      this.cancelFlush?.();
      this.cancelFlush = null;
    };
  }

  private markChanged(backendId: string, conversationId: string, runtime: ConversationRuntime): void {
    this.pending.set(key(backendId, conversationId), { backendId, conversationId, runtime });
    this.cancelFlush ??= this.schedule(() => {
      this.cancelFlush = null;
      this.flush();
    }, FLUSH_MS);
  }

  /** Reads the changed chats' messages now. */
  flush(): void {
    let changed = false;
    for (const [id, { backendId, conversationId, runtime }] of this.pending) {
      if (this.deps.excluded(backendId, conversationId)) {
        changed = this.entries.delete(id) || changed;
        continue;
      }
      const next = this.read(runtime.timeline);
      const old = this.entries.get(id);
      if (old && old.texts.length === next.texts.length && old.texts.every((text, index) => text === next.texts[index])) continue;
      // Re-inserted, so the map's order is least recently updated first.
      this.entries.delete(id);
      this.entries.set(id, next);
      changed = true;
    }
    this.pending.clear();
    while (this.entries.size > this.maxConversations) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    if (changed) this.version.set((value) => value + 1);
  }

  /** The searchable messages of `timeline` (newest first, as the runtime keeps it), up to the character limit. */
  private read(timeline: readonly TimelineEntry[]): Indexed {
    const texts: IndexedText[] = [];
    let chars = 0;
    for (const entry of timeline) {
      if (chars >= this.maxChars) break;
      if (!isSearchableMessage(entry)) continue;
      let text = this.rowText.get(entry);
      if (!text) {
        const line = compact(entry.subtitle);
        text = { text: line, lower: line.toLowerCase() };
        this.rowText.set(entry, text);
      }
      if (!text.text) continue;
      texts.push(text);
      chars += text.text.length;
    }
    return { texts };
  }

  /**
   * An excerpt of the newest indexed message of the conversation that
   * contains `needle` (lowercased and trimmed), or null. Private
   * conversations never match.
   */
  snippet(backendId: string, conversationId: string, needle: string): SearchSnippet | null {
    if (!needle) return null;
    const entry = this.entries.get(key(backendId, conversationId));
    if (!entry || this.deps.excluded(backendId, conversationId)) return null;
    for (const text of entry.texts) {
      if (!text.lower.includes(needle)) continue;
      const found = searchSnippet(text.text, needle, text.lower);
      if (found) return found;
    }
    return null;
  }

  /** Drops a conversation (deleted, or left the list). */
  forget(backendId: string, conversationId: string): void {
    const id = key(backendId, conversationId);
    this.pending.delete(id);
    if (this.entries.delete(id)) this.version.set((value) => value + 1);
  }

  /** Drops every conversation of a backend (removed, or this device may no longer read its history). */
  forgetBackend(backendId: string): void {
    const prefix = `${backendId}:`;
    let changed = false;
    for (const id of [...this.entries.keys()]) {
      if (id.startsWith(prefix)) changed = this.entries.delete(id) || changed;
    }
    for (const id of [...this.pending.keys()]) if (id.startsWith(prefix)) this.pending.delete(id);
    if (changed) this.version.set((value) => value + 1);
  }

  /** How many conversations are indexed (diagnostics, tests). */
  get size(): number {
    return this.entries.size;
  }
}
