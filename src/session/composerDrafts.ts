/**
 * Text another screen leaves for a composer that has not opened yet (the
 * desktop's `setConversationChatDraft`): the plan board starts a task's
 * conversation with its draft. A draft is keyed by backend and target: a
 * conversation id, or `new:<workspaceId>` for a new conversation's draft.
 * The composer takes it once when it opens; `onCreated` hears the id of the
 * conversation that draft became.
 */
export type ComposerDraft = {
  text: string;
  /** Called once, when the draft's first message created its conversation. */
  onCreated?: (conversationId: string) => void;
};

/** The target of a new conversation's draft in a workspace. */
export const newDraftTarget = (workspaceId: string) => `new:${workspaceId}`;

export class ComposerDrafts {
  private readonly drafts = new Map<string, ComposerDraft>();
  private readonly listeners = new Map<string, (text: string) => void>();

  /** Leaves text for the composer of `target`; a later one replaces it. */
  put(backendId: string, target: string, draft: ComposerDraft): void {
    this.drafts.set(`${backendId}\n${target}`, draft);
  }

  /**
   * Adds text to the composer of `target`: an open one appends it right away
   * (the Files tab's "add to conversation"); otherwise it waits like `put`.
   */
  append(backendId: string, target: string, text: string): void {
    const key = `${backendId}\n${target}`;
    const listener = this.listeners.get(key);
    if (listener) {
      listener(text);
      return;
    }
    const waiting = this.drafts.get(key);
    this.drafts.set(key, { ...waiting, text: waiting?.text ? `${waiting.text}${text}` : text });
  }

  /** The open composer of `target` hears appended text; returns the stop function. */
  listen(backendId: string, target: string, listener: (text: string) => void): () => void {
    const key = `${backendId}\n${target}`;
    this.listeners.set(key, listener);
    return () => {
      if (this.listeners.get(key) === listener) this.listeners.delete(key);
    };
  }

  /** The waiting draft of `target`, removed; `onCreated` fires at most once. */
  take(backendId: string, target: string): ComposerDraft | null {
    const key = `${backendId}\n${target}`;
    const draft = this.drafts.get(key);
    if (!draft) return null;
    this.drafts.delete(key);
    const { onCreated } = draft;
    let fired = false;
    return {
      text: draft.text,
      ...(onCreated ? {
        onCreated: (conversationId: string) => {
          if (fired) return;
          fired = true;
          onCreated(conversationId);
        },
      } : {}),
    };
  }
}

export const composerDrafts = new ComposerDrafts();
