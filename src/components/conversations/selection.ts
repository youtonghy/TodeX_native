import { createStore, type Store } from '../../session/store';

/**
 * The conversation open in the detail pane, as a `conversationKey`. Branches
 * and rows each select whether it is theirs, so opening or leaving a
 * conversation renders the two rows it touches rather than the whole tree
 * (it used to sit in the shared `TreeContext`).
 */
export const selectedConversation: Store<string | null> = createStore<string | null>(null);
