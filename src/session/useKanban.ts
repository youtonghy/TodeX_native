import { useEffect } from 'react';
import { kanbanTasks } from './index';
import type { KanbanSync, KanbanTask } from './kanbanTasks';
import { useStore } from './store';

const NO_TASKS: KanbanTask[] = [];
const INITIAL_SYNC: KanbanSync = { supported: true, timeZone: null, error: '' };

/** One backend's tasks, tombstones included. */
export function useKanbanTasks(backendId: string): KanbanTask[] {
  return useStore(kanbanTasks.byBackend, (state) => state[backendId] ?? NO_TASKS);
}

export function useKanbanSync(backendId: string): KanbanSync {
  return useStore(kanbanTasks.sync, (state) => state[backendId] ?? INITIAL_SYNC);
}

/**
 * The desktop sidebar's task chip of one conversation: how many tasks link
 * it and how many of them are not done. Numbers, so a row renders again only
 * when its own counts change, not on every edit of the board.
 */
export function useConversationTasks(backendId: string, conversationId: string, enabled = true): { count: number; pending: number } {
  // With the plan turned off (Settings → Features) rows show no task chips, as on the desktop.
  const count = useStore(kanbanTasks.byBackend, () => (enabled ? kanbanTasks.conversationMeta(backendId)[conversationId]?.count ?? 0 : 0));
  const pending = useStore(kanbanTasks.byBackend, () => (enabled ? kanbanTasks.conversationMeta(backendId)[conversationId]?.pending ?? 0 : 0));
  return { count, pending };
}

/** A plan screen is open: the board syncs every 15 s (else once a minute). */
export function useWatchKanban(): void {
  useEffect(() => kanbanTasks.watch(), []);
}
