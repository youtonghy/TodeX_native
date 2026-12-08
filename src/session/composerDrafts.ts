import type { SelectedSkill } from './composerSuggestions';
import type { ComposerAttachments } from './uploads';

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
  /** Goes on a line of its own after text already in the composer (a plan task's draft), not after a space. */
  line?: boolean;
  /** Opens the schedule picker once this draft's composer mounts (the plan board's "Schedule send…"). */
  schedule?: boolean;
  /** Called once, when the draft's first message created its conversation. */
  onCreated?: (conversationId: string) => void;
};

/** The target of a new conversation's draft in a workspace. */
export const newDraftTarget = (workspaceId: string) => `new:${workspaceId}`;

/**
 * `added` after the composer's `current` text: on its own line for a `line`
 * draft (the desktop's `setConversationChatDraft` from the plan), else after
 * a space unless the text already ends in whitespace.
 */
export function appendDraftText(current: string, added: string, line = false): string {
  if (!current || !added) return current || added;
  if (line) return current.trim() ? `${current.replace(/\s+$/, '')}\n${added}` : added;
  return /\s$/.test(current) ? current + added : `${current} ${added}`;
}

export class ComposerDrafts {
  private readonly drafts = new Map<string, ComposerDraft>();
  private readonly listeners = new Map<string, (text: string, line: boolean) => void>();

  /** Leaves text for the composer of `target`; a later one replaces it. */
  put(backendId: string, target: string, draft: ComposerDraft): void {
    this.drafts.set(`${backendId}\n${target}`, draft);
  }

  /**
   * Adds text to the composer of `target`: an open one appends it right away
   * (the Files tab's "add to conversation"); otherwise it waits like `put`.
   */
  append(backendId: string, target: string, text: string, { line = false }: { line?: boolean } = {}): void {
    const key = `${backendId}\n${target}`;
    const listener = this.listeners.get(key);
    if (listener) {
      listener(text, line);
      return;
    }
    const waiting = this.drafts.get(key);
    const joined = line ? appendDraftText(waiting?.text ?? '', text, true) : waiting?.text ? `${waiting.text}${text}` : text;
    this.drafts.set(key, { ...waiting, text: joined, ...(line || waiting?.line ? { line: true } : {}) });
  }

  /** The open composer of `target` hears appended text; returns the stop function. */
  listen(backendId: string, target: string, listener: (text: string, line: boolean) => void): () => void {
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
      ...(draft.line ? { line: true } : {}),
      ...(draft.schedule ? { schedule: true } : {}),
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

/** What a composer held when it closed: text, picked skills and its attachments (still uploading, if they were). */
export type RememberedComposer<Skill, Attachments> = { text: string; skills: readonly Skill[]; attachments: Attachments };

/** Composers remembered at most; the least recently saved goes first. */
const REMEMBERED_COMPOSERS = 50;

/**
 * Unsent composer contents per conversation or draft while the app runs (the
 * desktop's per-conversation `chatDrafts`, `composerAttachments` and selected
 * skills, also kept only in memory), so leaving a chat and coming back keeps
 * what was typed and attached. Keyed like `ComposerDrafts`. Separate from it:
 * that one is a hand-off taken once, this one is the composer's own state.
 */
export class ComposerMemory<Skill, Attachments> {
  private readonly entries = new Map<string, RememberedComposer<Skill, Attachments>>();

  get(backendId: string, target: string): RememberedComposer<Skill, Attachments> | undefined {
    return this.entries.get(`${backendId}\n${target}`);
  }

  /** Keeps a composer's contents; `empty` ones (nothing typed, picked or attached) are forgotten. */
  save(backendId: string, target: string, entry: RememberedComposer<Skill, Attachments>, empty: boolean): void {
    const key = `${backendId}\n${target}`;
    this.entries.delete(key);
    if (empty) return;
    this.entries.set(key, entry);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= REMEMBERED_COMPOSERS) break;
      this.entries.delete(oldest);
    }
  }

  /** Forgets a target (a deleted conversation, or a draft that became one). */
  drop(backendId: string, target: string): void {
    this.entries.delete(`${backendId}\n${target}`);
  }
}

export const composerMemory = new ComposerMemory<SelectedSkill, ComposerAttachments>();
