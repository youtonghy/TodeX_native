import { useCallback, useMemo, useRef } from 'react';
import { conversationList, kanbanTasks } from '../../session';
import { isPaired, type BackendProfile } from '../../session/backends';
import type { BackendConversations, ConversationItem, WorkspaceItem } from '../../session/conversations';
import type { KanbanTask } from '../../session/kanbanTasks';
import type { PlanTask } from '../../session/planCalendar';
import type { Store } from '../../session/store';
import { useStore } from '../../session/store';
import { useListedBackends } from '../../session/useBackends';
import { boardWorkspaces, labelWorkspaces } from './kanban-data';

/** The plan's backend filter value for every backend (the desktop's `ALL_BACKENDS`). */
export const ALL_BACKENDS = 'all';

/** Backends whose tasks the plan can show: paired and enabled. */
export function usePlanBackends(): BackendProfile[] {
  const profiles = useListedBackends();
  return useMemo(() => profiles.filter((profile) => isPaired(profile) && !profile.disabled), [profiles]);
}

/**
 * The concatenation of one part of several backends' state, the same array
 * while every part is: a screen re-renders only when a backend it shows
 * changed that part, not on every change of the store.
 */
function useConcat<T, P>(store: Store<Record<string, T>>, backendIds: readonly string[], pick: (state: T | undefined, backendId: string) => readonly P[]): P[] {
  const key = backendIds.join('\n');
  const cache = useRef<{ key: string; parts: readonly (readonly P[])[]; value: P[] } | null>(null);
  const select = useCallback((state: Record<string, T>) => {
    const ids = key ? key.split('\n') : [];
    const parts = ids.map((id) => pick(state[id], id));
    const last = cache.current;
    if (last && last.key === key && last.parts.length === parts.length && last.parts.every((part, index) => part === parts[index])) return last.value;
    const value = parts.flat();
    cache.current = { key, parts, value };
    return value;
  }, [key, pick]);
  // `pick` is a module-level function at every call site, so `select` changes with the backends only.
  return useStore(store, select);
}

const NO_WORKSPACES: WorkspaceItem[] = [];
const NO_CONVERSATIONS: ConversationItem[] = [];
const NO_TASKS: KanbanTask[] = [];
const pickWorkspaces = (data: BackendConversations | undefined) => (data ? data.workspaces : NO_WORKSPACES);
const pickConversations = (data: BackendConversations | undefined) => (data ? data.conversations : NO_CONVERSATIONS);
const pickTasks = (tasks: KanbanTask[] | undefined) => tasks ?? NO_TASKS;

/** Workspaces that can hold tasks on these backends, in sidebar order per backend, same names told apart by backend. */
export function usePlanWorkspaces(backendIds: readonly string[], profiles: readonly BackendProfile[]): WorkspaceItem[] {
  const raw = useConcat(conversationList.byBackend, backendIds, pickWorkspaces);
  return useMemo(() => {
    const names = new Map(profiles.map((profile) => [profile.id, profile.name]));
    const ordered = backendIds.flatMap((backendId) => boardWorkspaces({
      workspaces: raw.filter((workspace) => workspace.backendId === backendId), conversations: [], loading: false, error: '', loadedAt: 0,
    }));
    return labelWorkspaces(ordered, (backendId) => names.get(backendId));
  }, [raw, backendIds, profiles]);
}

/** These backends' conversations (for scheduled conversations on the agenda). */
export function usePlanConversations(backendIds: readonly string[]): ConversationItem[] {
  return useConcat(conversationList.byBackend, backendIds, pickConversations);
}

/** These backends' tasks with their backend, tombstones included. */
export function usePlanTasks(backendIds: readonly string[]): PlanTask[] {
  const key = backendIds.join('\n');
  const cache = useRef<{ key: string; parts: readonly (readonly KanbanTask[])[]; value: PlanTask[] } | null>(null);
  const select = useCallback((state: Record<string, KanbanTask[]>) => {
    const ids = key ? key.split('\n') : [];
    const parts = ids.map((id) => pickTasks(state[id]));
    const last = cache.current;
    if (last && last.key === key && last.parts.every((part, index) => part === parts[index]) && last.parts.length === parts.length) return last.value;
    const value = ids.flatMap((backendId, index) => (parts[index] ?? NO_TASKS).map((task) => ({ backendId, task })));
    cache.current = { key, parts, value };
    return value;
  }, [key]);
  return useStore(kanbanTasks.byBackend, select);
}
