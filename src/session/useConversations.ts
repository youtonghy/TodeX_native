import { conversationList } from './index';
import { conversationKey, type BackendConversations } from './conversations';
import { useStore } from './store';

const EMPTY: BackendConversations = { workspaces: [], conversations: [], loading: false, error: '', loadedAt: 0 };

export function useBackendConversations(backendId: string): BackendConversations {
  return useStore(conversationList.byBackend, (state) => state[backendId] ?? EMPTY);
}

export function usePins(): string[] {
  return useStore(conversationList.pins);
}

export function useSeen(): Record<string, number> {
  return useStore(conversationList.seen);
}

/** One conversation's read position: a row re-renders when its own position moves, not when another's does. */
export function useSeenSequence(backendId: string, conversationId: string): number | undefined {
  return useStore(conversationList.seen, (seen) => seen[conversationKey(backendId, conversationId)]);
}
