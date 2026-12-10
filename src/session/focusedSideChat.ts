import { useSyncExternalStore } from 'react';

/** A selection from a conversation, quoted into another one's composer. */
export type ChatQuote = { text: string; messageId?: string };

/**
 * The side chat on screen (the selected chat tab of a shown workbench), which
 * the main chat's selection can be quoted into.
 */
export type FocusedSideChat = {
  conversationId: string;
  addQuote: (quote: ChatQuote) => boolean;
};

let focused: FocusedSideChat | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * Marks `target` as the side chat on screen until the returned cleanup runs.
 * Only one tab is selected at a time, so the latest one wins.
 */
export function focusSideChat(target: FocusedSideChat): () => void {
  focused = target;
  emit();
  return () => {
    if (focused !== target) return;
    focused = null;
    emit();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getFocusedSideChat(): FocusedSideChat | null {
  return focused;
}

export function useFocusedSideChat(): FocusedSideChat | null {
  return useSyncExternalStore(subscribe, getFocusedSideChat, () => null);
}
