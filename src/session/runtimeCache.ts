import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';

/**
 * Pure-memory LRU of recently opened conversations' decrypted runtimes so
 * switching back and forth between conversations (especially in wide split
 * mode) renders immediately without re-reading disk cache or re-decrypting 300
 * events. Private (`ephemeral`) conversations are never stored here, and entries
 * are cleared whenever local history is dropped (revoked, re-keyed, removed)
 * or a conversation is deleted.
 */
export type CachedConversationRuntime = {
  runtime: ConversationRuntime;
  floor: number;
  hasEarlier: boolean;
  savedAt: number;
};

const MAX_CACHED_RUNTIMES = 5;

export class ConversationRuntimeCache {
  private readonly entries = new Map<string, CachedConversationRuntime>();

  constructor(private readonly maxEntries = MAX_CACHED_RUNTIMES) {}

  private key(backendId: string, conversationId: string): string {
    return `${backendId}\u0000${conversationId}`;
  }

  get(backendId: string, conversationId: string): CachedConversationRuntime | null {
    const key = this.key(backendId, conversationId);
    const hit = this.entries.get(key);
    if (!hit) return null;
    // Touch LRU order.
    this.entries.delete(key);
    this.entries.set(key, hit);
    return hit;
  }

  set(backendId: string, conversationId: string, entry: CachedConversationRuntime): void {
    const key = this.key(backendId, conversationId);
    this.entries.delete(key);
    this.entries.set(key, entry);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  forgetConversation(backendId: string, conversationId: string): void {
    this.entries.delete(this.key(backendId, conversationId));
  }

  forgetBackend(backendId: string): void {
    const prefix = `${backendId}\u0000`;
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) this.entries.delete(key);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

export const runtimeCache = new ConversationRuntimeCache();
