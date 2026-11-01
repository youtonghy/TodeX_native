import { useEffect } from 'react';
import { AppState } from 'react-native';
import { INITIAL_LINK_STATUS, type LinkStatus } from './link';
import { links } from './links';
import { historyKeys } from './index';
import { grantPending, type HistoryView } from './historyKeys';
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

/** Re-checks a grant this device waits for, on a timer and when the app comes back to the foreground. */
export function useGrantWatch(backendId: string): void {
  useEffect(() => {
    const stop = historyKeys.watchGrant(backendId);
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active' && grantPending(historyKeys.view(backendId))) void historyKeys.refresh(backendId);
    });
    return () => {
      stop();
      foreground.remove();
    };
  }, [backendId]);
}
