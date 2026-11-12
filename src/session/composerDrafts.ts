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

  /** Leaves text for the composer of `target`; a later one replaces it. */
  put(backendId: string, target: string, draft: ComposerDraft): void {
    this.drafts.set(`${backendId}\n${target}`, draft);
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
