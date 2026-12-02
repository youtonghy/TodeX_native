import type { BackendConversations } from './conversations';

/**
 * Where an open chat's conversation stands in its backend's list:
 * `unknown` until the backend answered (a cached list, a draft not created
 * yet, no list), `private` for a private conversation (the list's word on
 * those is not a deletion: they end with their daemon), else `listed` or
 * `missing`.
 */
export type ListPresence = 'unknown' | 'private' | 'listed' | 'missing';

export function listPresence(data: BackendConversations | undefined, conversationId: string | undefined): ListPresence {
  if (!data || !conversationId || !data.loadedAt || data.fromCache) return 'unknown';
  const entry = data.conversations.find((item) => item.id === conversationId);
  if (!entry) return 'missing';
  return entry.ephemeral ? 'private' : 'listed';
}

/**
 * Tells when a conversation the backend listed is gone from its list, i.e.
 * deleted elsewhere (another device, the backend's cleanup, Settings →
 * TodeX conversations): only after it was seen listed, so drafts, private
 * conversations and lists still loading never count. Reports once.
 */
export class DeletionWatcher {
  private seen = false;
  private reported = false;

  /** Feeds the latest presence; true the first time a seen conversation is missing. */
  update(presence: ListPresence): boolean {
    if (presence === 'listed') this.seen = true;
    if (presence === 'private') this.seen = false;
    if (presence !== 'missing' || !this.seen || this.reported) return false;
    this.reported = true;
    return true;
  }
}
