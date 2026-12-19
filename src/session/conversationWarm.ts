/**
 * Best-effort `conversation.warm` (TodeX_backend docs/API.md, 预热): asks the
 * backend to start a conversation's agent process before its first prompt,
 * so that prompt starts faster. Ported from the desktop's
 * `session/conversationWarm.ts` and the warm effect in `useTodeXSession`:
 * the open conversation is warmed when it opens and on every (re)connection
 * to its backend, at most once per 30 s, never while it runs a turn. Older
 * backends reject the command; the reply is not waited for, and its
 * `server.error` (request id `warm-…`) answers no pending command.
 */

/** Request-id prefix of `conversation.warm`. */
export const CONVERSATION_WARM_ID_PREFIX = 'warm';

/** A conversation is warmed at most once per this interval. */
export const CONVERSATION_WARM_INTERVAL_MS = 30_000;

/** Whether a `server.result` / `server.error` id belongs to a warm request. */
export function isConversationWarmRequestId(id: unknown): boolean {
  return typeof id === 'string' && id.startsWith(`${CONVERSATION_WARM_ID_PREFIX}-`);
}

/** Whether to warm `key` now: not while it runs a turn (its agent is already up), and not again within the interval. */
export function shouldWarmConversation(
  key: string,
  now: number,
  lastSentAt: ReadonlyMap<string, number>,
  busy: boolean,
): boolean {
  if (!key || busy) return false;
  const last = lastSentAt.get(key);
  return last === undefined || now - last >= CONVERSATION_WARM_INTERVAL_MS;
}

/** Drops the warm throttle for conversations whose resident agent was restarted so the next warm runs immediately. */
export function clearWarmThrottle(lastSentAt: Map<string, number>, conversationIds: Iterable<string>): void {
  for (const id of conversationIds) lastSentAt.delete(id);
}

export type ConversationWarmerDeps = {
  /** Sends a frame without waiting for its answer (`BackendLink.send`); false when the link is not open. */
  send: (backendId: string, type: string, payload: Record<string, unknown>, idPrefix: string) => boolean;
  now?: () => number;
};

/**
 * Remembers when each conversation was last warmed, per connection: a new
 * link epoch (the backend may have restarted meanwhile) warms it again, as
 * the desktop forgets a backend's warm times when it reconnects.
 */
export class ConversationWarmer {
  private readonly sentAt = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly deps: ConversationWarmerDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  /** Warms the conversation unless it is busy or was warmed on this connection within the interval; true when sent. */
  warm(backendId: string, conversationId: string, linkEpoch: number, busy: boolean): boolean {
    if (!backendId || !conversationId) return false;
    const now = this.now();
    const key = JSON.stringify([backendId, linkEpoch, conversationId]);
    if (!shouldWarmConversation(key, now, this.sentAt, busy)) return false;
    if (!this.deps.send(backendId, 'conversation.warm', { conversationId }, CONVERSATION_WARM_ID_PREFIX)) return false;
    // Times past the interval decide nothing any more.
    for (const [old, at] of this.sentAt) if (now - at >= CONVERSATION_WARM_INTERVAL_MS) this.sentAt.delete(old);
    this.sentAt.set(key, now);
    return true;
  }

  /** Drops warm throttle entries for `backendId` (filtered to `conversationIds` when given). */
  clear(backendId: string, conversationIds?: Iterable<string>): void {
    const filter = conversationIds ? new Set(conversationIds) : null;
    const keys: string[] = [];
    for (const key of this.sentAt.keys()) {
      try {
        const parsed = JSON.parse(key) as unknown;
        if (!Array.isArray(parsed) || parsed[0] !== backendId) continue;
        if (filter && (typeof parsed[2] !== 'string' || !filter.has(parsed[2]))) continue;
        keys.push(key);
      } catch {
        // Ignore malformed keys.
      }
    }
    clearWarmThrottle(this.sentAt, keys);
  }
}
