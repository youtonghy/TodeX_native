import { useEffect } from 'react';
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

/**
 * These conversations' titles are on screen (every one of the backend's
 * without `ids`): the list decrypts titles only once something shows them.
 */
export function useWantTitles(backendId: string, ids?: readonly string[]): void {
  const key = ids ? ids.join('\n') : '*';
  useEffect(() => {
    if (!backendId || !key) return;
    conversationList.wantTitles(backendId, key === '*' ? undefined : key.split('\n'));
  }, [backendId, key]);
}
