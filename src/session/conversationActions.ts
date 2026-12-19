import type { ProviderDescriptor, V2ApiClient } from '@todex/protocol/v2';
import { t } from '../i18n';
import { ProtocolCommandError } from './commands';
import type { ConversationItem, ConversationList } from './conversations';
import type { LinkHandle } from './link';

/** What the actions use of a backend's link. */
export type ActionLinks = {
  link: (id: string) => (Pick<LinkHandle, 'request'> & { api: () => Pick<V2ApiClient, 'updateConversation' | 'deleteConversation' | 'getConversation' | 'cancel'> | null }) | undefined;
};

/** What the actions menu offers for a conversation. */
export function availableActions(item: ConversationItem, providers: readonly ProviderDescriptor[]) {
  const capabilities = providers.find((provider) => provider.id === item.provider)?.capabilities;
  return {
    rename: !item.legacyPlaintext,
    // Private conversations cannot be forked; the agent must declare it.
    fork: !item.legacyPlaintext && !item.ephemeral && (capabilities?.controlActions ?? []).includes('fork'),
    pin: !item.ephemeral,
    delete: true,
  };
}

/** Lifecycle notifications for deleted or forked conversations. */
export type ConversationActionHooks = {
  onRemove?: (backendId: string, conversationId: string) => void;
  onFork?: (backendId: string, sourceId: string, forkedId: string, forkedLastSequence: number) => void;
};

/** Rename, delete and fork through the backend, keeping the list in step (the desktop's sidebar menu). */
export class ConversationActions {
  /** Conversations deleted through this device's menu (`delete`), so an open chat leaves without a "deleted" notice. */
  private readonly deletedHere = new Set<string>();

  constructor(
    private readonly links: ActionLinks,
    private readonly list: Pick<ConversationList, 'upsert' | 'remove' | 'rememberTitle' | 'refresh' | 'togglePin'>
      & Partial<Pick<ConversationList, 'find' | 'data'>>,
    private readonly hooks?: ConversationActionHooks,
  ) {}

  async rename(item: ConversationItem, title: string): Promise<void> {
    const api = this.links.link(item.backendId)?.api();
    if (!api) throw new Error(t('history.notConnected'));
    const trimmed = title.trim();
    try {
      const manifest = await api.updateConversation(item.id, { title: trimmed });
      this.list.upsert(item.backendId, manifest);
      // The backend stores the title encrypted; keep the plaintext we just set.
      this.list.rememberTitle(item.backendId, item.id, trimmed);
    } catch (error) {
      throw new Error(error instanceof Error && error.message ? error.message : t('sess.renameFailed'));
    }
  }

  async delete(item: ConversationItem): Promise<void> {
    if (item.status === 'running' || item.status === 'waiting_permission') throw new Error(t('sidebar.deleteRunning'));
    const api = this.links.link(item.backendId)?.api();
    if (!api) throw new Error(t('history.notConnected'));
    try {
      await api.deleteConversation(item.id);
    } catch (error) {
      throw new Error(error instanceof Error && /CONFLICT/.test(error.message) ? t('sidebar.deleteRunning') : t('sidebar.deleteFailed'));
    }
    this.deletedHere.add(`${item.backendId}:${item.id}`);
    this.forgetConversations(item.backendId, [item.id]);
  }

  wasDeletedHere(backendId: string, conversationId: string): boolean {
    return this.deletedHere.has(`${backendId}:${conversationId}`);
  }

  /**
   * Drops everything this device holds of conversations the backend deleted
   * (by the menu's delete or a history cleanup) and of the Agent Calling
   * children they called, then reads the list again: the desktop's
   * `forgetDeletedConversations`, with `deleteConversation`'s children.
   */
  forgetConversations(backendId: string, conversationIds: readonly string[]): void {
    if (!conversationIds.length) return;
    const gone = new Set(conversationIds);
    // Children kept in the list (`addChild`), and theirs in turn.
    const conversations = this.list.data?.(backendId).conversations ?? [];
    for (let grew = true; grew;) {
      grew = false;
      for (const entry of conversations) {
        const parent = entry.manifest.parentConversationId;
        if (parent && gone.has(parent) && !gone.has(entry.id)) {
          gone.add(entry.id);
          grew = true;
        }
      }
    }
    const ids = [...gone];
    if ('removeMany' in this.list && typeof this.list.removeMany === 'function') {
      this.list.removeMany(backendId, ids);
    } else {
      for (const id of ids) this.list.remove(backendId, id);
    }
    for (const id of ids) this.hooks?.onRemove?.(backendId, id);
    void this.list.refresh(backendId);
  }

  /**
   * Forks the conversation; with `throughTurnId`, only its history through
   * that finished turn (the agent's `forkAt`, the desktop's fork from an
   * earlier reply). Resolves the new conversation's id.
   */
  async fork(item: ConversationItem, throughTurnId?: string): Promise<string> {
    const link = this.links.link(item.backendId);
    if (!link) throw new Error(t('history.notConnected'));
    // The backend refuses to fork private conversations.
    if (item.ephemeral) throw new Error(t('private.forkRefused'));
    if (item.status === 'running' || item.status === 'waiting_permission') throw new Error(t('sess.forkBusy'));
    let result: Record<string, unknown>;
    try {
      result = await link.request('conversation.fork', {
        conversationId: item.id,
        ...(item.title ? { title: t('sess.forkTitle', { title: item.title }) } : {}),
        ...(throughTurnId ? { throughTurnId } : {}),
      }, 30_000);
    } catch (error) {
      throw new Error(error instanceof ProtocolCommandError ? error.message : t('sess.forkFailed'));
    }
    const id = typeof result.conversationId === 'string' ? result.conversationId : '';
    await this.list.refresh(item.backendId);
    if (!id) throw new Error(t('sess.forkNoId'));
    const forked = this.list.find?.(item.backendId, id);
    this.hooks?.onFork?.(item.backendId, item.id, id, forked?.lastSequence ?? item.lastSequence);
    return id;
  }

  /**
   * Makes a child conversation (Agent Calling) openable: children are left out
   * of the backend's list, so it is read by id and kept in the list, where
   * the sidebar hides it (the desktop's `openAgentCallConversation`). As
   * there, a calling conversation no longer in the backend's loaded list is
   * refused (`agentCalls.parentMissing`); a list still loading is not judged.
   */
  async addChild(backendId: string, childConversationId: string, parentConversationId?: string): Promise<void> {
    if (this.list.find?.(backendId, childConversationId)) return;
    if (parentConversationId && this.list.find && this.list.data?.(backendId).loadedAt
      && !this.list.find(backendId, parentConversationId)) {
      throw new Error(t('agentCalls.parentMissing'));
    }
    const api = this.links.link(backendId)?.api();
    if (!api) throw new Error(t('history.notConnected'));
    this.list.upsert(backendId, await api.getConversation(childConversationId));
  }

  /** Cancels a child conversation's running turn through the parent's backend (the desktop's `cancelAgentCall`). */
  async cancelChild(backendId: string, childConversationId: string, childTurnId?: string): Promise<void> {
    const api = this.links.link(backendId)?.api();
    if (!api) throw new Error(t('history.notConnected'));
    await api.cancel(childConversationId, childTurnId);
  }

  togglePin(item: ConversationItem): void {
    this.list.togglePin(item.backendId, item.id);
  }
}
