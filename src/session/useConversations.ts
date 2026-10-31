import { conversationList } from './index';
import type { BackendConversations } from './conversations';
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
