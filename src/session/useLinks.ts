import { INITIAL_LINK_STATUS, type LinkStatus } from './link';
import { links } from './links';
import { historyKeys } from './index';
import type { HistoryView } from './historyKeys';
import { useStore } from './store';

export function useLinkStatus(backendId: string): LinkStatus {
  return useStore(links.statuses, (statuses) => statuses[backendId] ?? INITIAL_LINK_STATUS);
}

const IDLE_VIEW: HistoryView = { status: 'idle', accessRevoked: false };

export function useHistoryView(backendId: string): HistoryView {
  return useStore(historyKeys.views, (views) => views[backendId] ?? IDLE_VIEW);
}

export function useDismissedRecoveryNotices(): string[] {
  return useStore(historyKeys.dismissedNotices);
}
