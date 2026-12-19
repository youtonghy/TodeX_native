import { AppState } from 'react-native';
import type { SecureResponse } from '@todex/protocol/secureTransport';
import {
  KANBAN_TASK_PRIORITIES,
  KANBAN_TASK_STATUSES,
  mergeKanbanTasks,
  normalizeKanbanTask,
  parseKanbanSyncResponse,
  parseKanbanTimeZone,
  prepareKanbanSyncPayload,
  type KanbanTask,
  type KanbanTaskPriority,
  type KanbanTaskSchedule,
  type KanbanTaskStatus,
  type KanbanTimeZone,
} from '@todex/protocol/todex';
import { t } from '../i18n';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import type { LinkEvents, LinkHandle } from './link';
import type { AppStateSource } from './links';
import { createStore, type Store } from './store';

export type { KanbanTask, KanbanTaskPriority, KanbanTaskSchedule, KanbanTaskStatus, KanbanTimeZone };

export const kanbanTaskStatuses: readonly KanbanTaskStatus[] = KANBAN_TASK_STATUSES;
export const kanbanTaskPriorities: readonly KanbanTaskPriority[] = KANBAN_TASK_PRIORITIES;

// Limits and timings of the desktop's `session/kanbanTasks.ts` (the backend checks the same limits).
export const KANBAN_TASK_TITLE_LIMIT = 200;
export const KANBAN_TASK_DESCRIPTION_LIMIT = 2000;
export const KANBAN_TASK_LIMIT = 500;
const KANBAN_TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** The desktop's `WORKSPACE_SYNC_DEBOUNCE_MS`. */
export const KANBAN_PUSH_DEBOUNCE_MS = 900;
export const KANBAN_POLL_INTERVAL_MS = 15_000;
/**
 * Without a plan screen open (`watch`), a pull at most this often: the board
 * then only feeds the conversation rows' planning chip, and each pull is a
 * sealed request and a whole board to compare on the JS thread.
 */
export const KANBAN_IDLE_POLL_INTERVAL_MS = 60_000;
const STORAGE_KEY = 'kanban.tasks.v1';
const DUE_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** One backend's sync state. */
export type KanbanSync = {
  /** False once the backend answered 404: it predates the board, which stays on this device for it. */
  supported: boolean;
  /** The backend's zone (schedules run in its local time); null before the first answer. */
  timeZone: KanbanTimeZone | null;
  /** The backend refused the board (too many tasks, an invalid field); '' after an accepted push. */
  error: string;
};

const INITIAL_SYNC: KanbanSync = { supported: true, timeZone: null, error: '' };

type Timers = {
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

const globalTimers: Timers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export type KanbanLinks = {
  link: (id: string) => LinkHandle | undefined;
  listen: (events: LinkEvents) => () => void;
};

export type KanbanDeps = {
  kv?: KeyValueStore;
  timers?: Timers;
  now?: () => number;
  random?: () => number;
};

/** Push and poll bookkeeping of one backend (not shown, so not in a store). */
type SyncLink = {
  pushTimer: unknown;
  pushInFlight: boolean;
  pushAgain: boolean;
  pullInFlight: Promise<void> | null;
  poll: unknown;
  /** When the last pull started. */
  pulledAt: number;
  etag?: string;
};

export type NewKanbanTask = { description?: string; startDate?: string; dueDate?: string; priority?: KanbanTaskPriority; parentId?: string };

/**
 * A task's date range (the desktop's `kanbanTaskDates`): a valid due date
 * ends it, and a start is kept only before it (a one-day range is just the
 * due date).
 */
export function kanbanTaskDates(startDate: string | undefined, dueDate: string | undefined): { startDate?: string; dueDate?: string } {
  if (!dueDate || !DUE_DATE.test(dueDate)) return {};
  return startDate && DUE_DATE.test(startDate) && startDate < dueDate ? { startDate, dueDate } : { dueDate };
}

/** Manual order, then creation (the desktop's `compareKanbanTasks`). */
export function compareKanbanTasks(a: KanbanTask, b: KanbanTask): number {
  return (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER)
    || a.createdAt - b.createdAt
    || a.id.localeCompare(b.id);
}

/** Active subtasks of a task, in their manual order. */
export function kanbanSubtasks(all: readonly KanbanTask[], parentId: string): KanbanTask[] {
  return all.filter((task) => task.parentId === parentId && !task.deletedAt).sort(compareKanbanTasks);
}

/** Attached conversation ids; tolerates the legacy single `conversationId`. */
export function kanbanTaskConversationIds(task: KanbanTask): string[] {
  return task.conversationIds ?? (task.conversationId ? [task.conversationId] : []);
}

/** A task holds one conversation; once split into subtasks, each subtask holds its own instead. */
export function kanbanTaskCanStartConversation(task: KanbanTask, all: readonly KanbanTask[]): boolean {
  return kanbanTaskConversationIds(task).length === 0
    && !all.some((item) => item.parentId === task.id && !item.deletedAt);
}

/** A workspace's board tasks: subtasks show inside their parent; one whose parent is gone stands alone. */
export function kanbanTasksForWorkspace(all: readonly KanbanTask[], workspaceId: string): KanbanTask[] {
  const parents = new Set(all.filter((task) => !task.deletedAt && !task.parentId).map((task) => task.id));
  return all
    .filter((task) => task.workspaceId === workspaceId && !task.deletedAt && !(task.parentId && parents.has(task.parentId)))
    .sort(compareKanbanTasks);
}

export function isKanbanTaskOverdue(task: KanbanTask, now = new Date()): boolean {
  if (!task.dueDate || task.status === 'done') return false;
  const pad = (value: number) => String(value).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return task.dueDate < today;
}

/** The text a task's new conversation starts with (the desktop's `kanbanTaskDraftText`). */
export function kanbanTaskDraftText(task: KanbanTask): string {
  // A subtask's description is its prompt.
  if (task.parentId && task.description) return task.description;
  const lines = [t('kanban.draftTask', { title: task.title })];
  if (task.description) lines.push(t('kanban.draftDesc', { description: task.description }));
  if (task.startDate) lines.push(t('kanban.draftStart', { startDate: task.startDate }));
  if (task.dueDate) lines.push(t('kanban.draftDue', { dueDate: task.dueDate }));
  return lines.join('\n');
}

/** Display label of the backend zone, e.g. `Asia/Shanghai (UTC+08:00)`. */
export function kanbanTimeZoneLabel(zone: KanbanTimeZone): string {
  const sign = zone.offsetMinutes < 0 ? '-' : '+';
  const minutes = Math.abs(zone.offsetMinutes);
  const offset = `UTC${sign}${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  return zone.name ? `${zone.name} (${offset})` : offset;
}

/** Linked-task count per conversation, and how many of them are not done (the desktop sidebar's chip). */
export type ConversationTaskMeta = { count: number; pending: number };

/** Per conversation of one backend: the desktop sidebar's `conversationTaskMetaMap` (first linked conversation only). */
export function conversationTaskMeta(tasks: readonly KanbanTask[]): Record<string, ConversationTaskMeta> {
  const map: Record<string, ConversationTaskMeta> = {};
  for (const task of tasks) {
    if (!task.conversationId || task.deletedAt) continue;
    const meta = map[task.conversationId] ??= { count: 0, pending: 0 };
    meta.count += 1;
    if (task.status !== 'done') meta.pending += 1;
  }
  return map;
}

function errorMessage(response: SecureResponse): string {
  const fallback = t('kanban.syncFailed');
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(response.body));
    const record = value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
    const inner: unknown = record.error;
    const error = inner && typeof inner === 'object' && !Array.isArray(inner) ? Object.fromEntries(Object.entries(inner)) : record;
    const message = typeof error.message === 'string' ? error.message.trim() : '';
    if (message) return `${fallback}: ${message}`;
  } catch {
    // Not JSON: the status says enough.
  }
  return `${fallback} (HTTP ${response.status})`;
}

function readJson(response: SecureResponse): unknown {
  return JSON.parse(new TextDecoder().decode(response.body)) as unknown;
}

/**
 * The plan's tasks per backend, ported from the desktop's
 * `session/kanbanTasks.ts`. Each backend keeps the tasks of its own
 * workspaces: they are pulled (`GET /v2/kanban/tasks`) when its link opens
 * and every 15 s while the app is in the foreground and the link stays
 * open, merged last-writer-wins with the protocol's `mergeKanbanTasks`, and
 * local edits are pushed (`PUT`) after a short debounce. Deletions are
 * tombstones (`deletedAt`) so they propagate; readers filter them out. A
 * backend answering 404 predates the board: its tasks stay on this device
 * until the link opens again. Everything is cached in AsyncStorage.
 */
export class KanbanTasks {
  /** Every backend's tasks, tombstones included. */
  readonly byBackend: Store<Record<string, KanbanTask[]>> = createStore<Record<string, KanbanTask[]>>({});
  readonly sync: Store<Record<string, KanbanSync>> = createStore<Record<string, KanbanSync>>({});
  private readonly links = new Map<string, SyncLink>();
  private readonly kv: KeyValueStore;
  private readonly timers: Timers;
  private readonly now: () => number;
  private readonly random: () => number;
  private hydration: Promise<void> | null = null;
  private appState: AppStateSource | null = null;
  /** Plan screens open now (`watch`). */
  private watchers = 0;
  /** Per-backend chip data, rebuilt only when that backend's list changes. */
  private metaCache = new Map<string, { tasks: KanbanTask[]; meta: Record<string, ConversationTaskMeta> }>();

  constructor(private readonly backendLinks: KanbanLinks, deps: KanbanDeps = {}) {
    this.kv = deps.kv ?? keyValueStore;
    this.timers = deps.timers ?? globalTimers;
    this.now = deps.now ?? (() => Date.now());
    this.random = deps.random ?? Math.random;
  }

  /** Loads the cache and follows the links; returns a stop function. */
  attach(appState: AppStateSource = AppState): () => void {
    this.appState = appState;
    void this.hydrate();
    const stop = this.backendLinks.listen({
      onOpen: (link) => this.onOpen(link.id),
      onClose: (link) => this.stopPolling(link.id),
    });
    return () => {
      stop();
      for (const id of [...this.links.keys()]) this.stopPolling(id);
    };
  }

  /** Reads the cached tasks once; edits made before it finished are kept on top. */
  hydrate(): Promise<void> {
    this.hydration ??= this.kv.getJson(STORAGE_KEY).then((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const cached: Record<string, KanbanTask[]> = {};
      for (const [backendId, list] of Object.entries(value)) {
        if (!Array.isArray(list)) continue;
        cached[backendId] = list.map(normalizeKanbanTask).filter((task): task is KanbanTask => task !== null);
      }
      this.byBackend.set((current) => {
        const next = { ...cached };
        for (const [backendId, list] of Object.entries(current)) next[backendId] = mergeKanbanTasks(cached[backendId] ?? [], list);
        return next;
      });
    }).catch(() => undefined);
    return this.hydration;
  }

  /** One backend's tasks, tombstones included. */
  tasks(backendId: string): KanbanTask[] {
    return this.byBackend.get()[backendId] ?? [];
  }

  syncState(backendId: string): KanbanSync {
    return this.sync.get()[backendId] ?? INITIAL_SYNC;
  }

  /** The chip data of one backend's conversations; the same object while its tasks are unchanged. */
  conversationMeta(backendId: string): Record<string, ConversationTaskMeta> {
    const tasks = this.tasks(backendId);
    const cached = this.metaCache.get(backendId);
    if (cached?.tasks === tasks) return cached.meta;
    const meta = conversationTaskMeta(tasks);
    this.metaCache.set(backendId, { tasks, meta });
    return meta;
  }

  // ---- Sync ----

  /**
   * A plan screen is open: poll every `KANBAN_POLL_INTERVAL_MS` (and pull at
   * once) until the returned function is called.
   */
  watch(): () => void {
    this.watchers += 1;
    if (this.watchers === 1) for (const backendId of this.links.keys()) if (this.links.get(backendId)?.poll !== null) void this.refresh(backendId);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      this.watchers -= 1;
    };
  }

  /** Pulls one backend's tasks and uploads what it does not know yet. */
  refresh(backendId: string): Promise<void> {
    const entry = this.entry(backendId);
    if (entry.pullInFlight) return entry.pullInFlight;
    entry.pulledAt = this.now();
    const run = this.pull(backendId).finally(() => { entry.pullInFlight = null; });
    entry.pullInFlight = run;
    return run;
  }

  private onOpen(backendId: string): void {
    // A reconnect may reach an upgraded backend: ask again.
    this.entry(backendId).etag = undefined;
    this.patchSync(backendId, { supported: true });
    void this.hydrate().then(() => this.refresh(backendId));
    this.stopPolling(backendId);
    const entry = this.entry(backendId);
    entry.poll = this.timers.setInterval(() => {
      // In the background the next tick after returning catches up.
      if (this.appState && this.appState.currentState !== 'active') return;
      if (!this.watchers && this.now() - entry.pulledAt < KANBAN_IDLE_POLL_INTERVAL_MS) return;
      void this.refresh(backendId);
    }, KANBAN_POLL_INTERVAL_MS);
  }

  private stopPolling(backendId: string): void {
    const entry = this.links.get(backendId);
    if (!entry) return;
    if (entry.poll !== null) this.timers.clearInterval(entry.poll);
    entry.poll = null;
  }

  private entry(backendId: string): SyncLink {
    let entry = this.links.get(backendId);
    if (!entry) {
      entry = { pushTimer: null, pushInFlight: false, pushAgain: false, pullInFlight: null, poll: null, pulledAt: 0 };
      this.links.set(backendId, entry);
    }
    return entry;
  }

  private openLink(backendId: string): LinkHandle | null {
    const link = this.backendLinks.link(backendId);
    return link && link.status.get().phase === 'open' ? link : null;
  }

  private async pull(backendId: string): Promise<void> {
    const link = this.openLink(backendId);
    if (!link || !this.syncState(backendId).supported) return;
    const entry = this.entry(backendId);
    try {
      const headers: Record<string, string> = { accept: 'application/json' };
      if (entry.etag) headers['if-none-match'] = entry.etag;
      const response = await link.fetch({ method: 'GET', path: '/v2/kanban/tasks', headers });
      if (response.status === 304) {
        if (response.headers.etag) entry.etag = response.headers.etag;
        return;
      }
      if (response.status === 404) {
        this.patchSync(backendId, { supported: false });
        return;
      }
      if (response.status < 200 || response.status >= 300) throw new Error(errorMessage(response));
      if (response.headers.etag) entry.etag = response.headers.etag;
      const body = readJson(response);
      this.applyRemote(backendId, body);
      // Upload local additions and tombstones the backend does not know yet;
      // an unchanged board is not sent back on every poll.
      const remote = parseKanbanSyncResponse(body);
      if (JSON.stringify(prepareKanbanSyncPayload(this.tasks(backendId))) !== JSON.stringify(prepareKanbanSyncPayload(remote))) {
        this.schedulePush(backendId);
      }
    } catch {
      // A failed poll changes nothing; the next one tries again.
    }
  }

  private applyRemote(backendId: string, body: unknown): void {
    const zone = parseKanbanTimeZone(body);
    const current = this.syncState(backendId).timeZone;
    if (current?.name !== zone?.name || current?.offsetMinutes !== zone?.offsetMinutes) this.patchSync(backendId, { timeZone: zone });
    const tasks = this.tasks(backendId);
    const next = mergeKanbanTasks(tasks, parseKanbanSyncResponse(body));
    if (JSON.stringify(next) !== JSON.stringify(tasks)) this.commit(backendId, next, { push: false });
  }

  private schedulePush(backendId: string): void {
    if (!this.syncState(backendId).supported) return;
    const entry = this.entry(backendId);
    if (entry.pushTimer !== null) this.timers.clearTimeout(entry.pushTimer);
    entry.pushTimer = this.timers.setTimeout(() => {
      entry.pushTimer = null;
      void this.push(backendId);
    }, KANBAN_PUSH_DEBOUNCE_MS);
  }

  private async push(backendId: string): Promise<void> {
    const link = this.openLink(backendId);
    if (!link || !this.syncState(backendId).supported) return;
    const entry = this.entry(backendId);
    if (entry.pushInFlight) {
      entry.pushAgain = true;
      return;
    }
    entry.pushInFlight = true;
    try {
      const response = await link.fetch({
        method: 'PUT',
        path: '/v2/kanban/tasks',
        body: JSON.stringify({ tasks: prepareKanbanSyncPayload(this.tasks(backendId)) }),
        headers: { 'content-type': 'application/json', accept: 'application/json' },
      });
      if (response.status === 404) {
        this.patchSync(backendId, { supported: false });
        return;
      }
      if (response.status < 200 || response.status >= 300) {
        // The backend refused the board itself: retrying cannot help, so it
        // is shown (once per distinct refusal) until a push is accepted.
        if (response.status < 500) this.patchSync(backendId, { error: errorMessage(response) });
        return;
      }
      this.patchSync(backendId, { error: '' });
      this.applyRemote(backendId, readJson(response));
    } catch {
      // Transport failure: the next poll compares and pushes again.
    } finally {
      entry.pushInFlight = false;
      if (entry.pushAgain) {
        entry.pushAgain = false;
        this.schedulePush(backendId);
      }
    }
  }

  private patchSync(backendId: string, patch: Partial<KanbanSync>): void {
    this.sync.set((state) => {
      const current = state[backendId] ?? INITIAL_SYNC;
      const changed = (Object.keys(patch) as (keyof KanbanSync)[]).some((key) => patch[key] !== current[key]);
      return changed ? { ...state, [backendId]: { ...current, ...patch } } : state;
    });
  }

  private commit(backendId: string, next: KanbanTask[], options?: { push?: boolean }): void {
    const cutoff = this.now() - KANBAN_TOMBSTONE_RETENTION_MS;
    const kept = next.filter((task) => !task.deletedAt || task.deletedAt >= cutoff);
    this.byBackend.set((state) => ({ ...state, [backendId]: kept }));
    void this.kv.setJson(STORAGE_KEY, this.byBackend.get()).catch(() => undefined);
    if (options?.push !== false) this.schedulePush(backendId);
  }

  /** Replaces tasks by id; nothing is committed when no task changed. */
  private update(backendId: string, change: (task: KanbanTask) => KanbanTask): void {
    const tasks = this.tasks(backendId);
    let changed = false;
    const next = tasks.map((task) => {
      const updated = change(task);
      if (updated !== task) changed = true;
      return updated;
    });
    if (changed) this.commit(backendId, next);
  }

  // ---- Edits (the desktop's, per backend) ----

  /** Adds a task (or, with `parentId`, a subtask in its parent's workspace); null when refused. */
  add(backendId: string, workspaceId: string, title: string, details: NewKanbanTask = {}): KanbanTask | null {
    const tasks = this.tasks(backendId);
    const name = title.trim().slice(0, KANBAN_TASK_TITLE_LIMIT);
    const activeCount = tasks.filter((task) => !task.deletedAt).length;
    // Subtasks are one level deep and live in their parent's workspace.
    const parent = details.parentId ? tasks.find((task) => task.id === details.parentId && !task.deletedAt && !task.parentId) : undefined;
    if (details.parentId && !parent) return null;
    const workspace = parent ? parent.workspaceId : workspaceId;
    if (!workspace || !name || activeCount >= KANBAN_TASK_LIMIT) return null;
    const description = details.description?.trim().slice(0, KANBAN_TASK_DESCRIPTION_LIMIT) || undefined;
    const { startDate, dueDate } = kanbanTaskDates(details.startDate, details.dueDate);
    const now = this.now();
    // Append after manually ordered siblings; untouched groups stay unordered so they keep their creation order.
    const groupOrders = (parent
      ? tasks.filter((item) => item.parentId === parent.id && !item.deletedAt)
      : tasks.filter((item) => item.workspaceId === workspace && item.status === 'planned' && !item.deletedAt && !item.parentId))
      .map((item) => item.sortOrder)
      .filter((order): order is number => order !== undefined);
    const task: KanbanTask = {
      id: `task-${now.toString(36)}-${this.random().toString(36).slice(2, 8)}`,
      workspaceId: workspace,
      title: name,
      ...(description ? { description } : {}),
      ...(startDate ? { startDate } : {}),
      ...(dueDate ? { dueDate } : {}),
      status: 'planned',
      ...(parent ? { parentId: parent.id } : {}),
      ...(details.priority && kanbanTaskPriorities.includes(details.priority) ? { priority: details.priority } : {}),
      ...(groupOrders.length ? { sortOrder: Math.max(...groupOrders) + 1 } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.commit(backendId, [...tasks, task]);
    return task;
  }

  rename(backendId: string, id: string, title: string): void {
    const name = title.trim().slice(0, KANBAN_TASK_TITLE_LIMIT);
    if (!name) return;
    this.update(backendId, (task) => (
      task.id === id && !task.deletedAt && task.title !== name ? { ...task, title: name, updatedAt: this.now() } : task
    ));
  }

  setPriority(backendId: string, id: string, priority: KanbanTaskPriority | null): void {
    this.update(backendId, (task) => {
      if (task.id !== id || task.deletedAt || (task.priority ?? null) === priority) return task;
      const next: KanbanTask = { ...task, updatedAt: this.now() };
      if (priority && kanbanTaskPriorities.includes(priority)) next.priority = priority;
      else delete next.priority;
      return next;
    });
  }

  /**
   * Edits the description and date range; an empty value clears the field.
   * Setting `dueDate` without `startDate` makes a one-day task (the
   * desktop's `updateKanbanTaskDetails`).
   */
  updateDetails(backendId: string, id: string, details: { description?: string; startDate?: string; dueDate?: string }): void {
    this.update(backendId, (task) => {
      if (task.id !== id || task.deletedAt) return task;
      const next: KanbanTask = { ...task };
      if (details.description !== undefined) {
        const description = details.description.trim().slice(0, KANBAN_TASK_DESCRIPTION_LIMIT);
        if (description) next.description = description;
        else delete next.description;
      }
      if (details.dueDate !== undefined || details.startDate !== undefined) {
        const dates = kanbanTaskDates(details.startDate, details.dueDate ?? task.dueDate);
        delete next.startDate;
        delete next.dueDate;
        Object.assign(next, dates);
      }
      if (next.description === task.description && next.startDate === task.startDate && next.dueDate === task.dueDate) return task;
      return { ...next, updatedAt: this.now() };
    });
  }

  setStatus(backendId: string, id: string, status: KanbanTaskStatus): void {
    if (!kanbanTaskStatuses.includes(status)) return;
    const task = this.tasks(backendId).find((item) => item.id === id && !item.deletedAt);
    if (!task || task.status === status) return;
    if (task.parentId) {
      this.update(backendId, (item) => (item.id === id ? { ...item, status, updatedAt: this.now() } : item));
      this.rollUpParentStatus(backendId, task.parentId);
      return;
    }
    // A status change appends the task at the end of the target group.
    this.move(backendId, [id], { workspaceId: task.workspaceId, status, index: Number.MAX_SAFE_INTEGER });
  }

  /** The parent follows its subtasks: done once all are, in progress once any has started (or one reopens after the parent was done). */
  private rollUpParentStatus(backendId: string, parentId: string): void {
    const tasks = this.tasks(backendId);
    const parent = tasks.find((item) => item.id === parentId && !item.deletedAt);
    const children = tasks.filter((item) => item.parentId === parentId && !item.deletedAt);
    if (!parent || !children.length) return;
    const next: KanbanTaskStatus = children.every((item) => item.status === 'done')
      ? 'done'
      : children.some((item) => item.status !== 'planned') || parent.status === 'done' ? 'in-progress' : parent.status;
    if (next !== parent.status) this.setStatus(backendId, parent.id, next);
  }

  /** Reorders a subtask among its siblings. */
  moveSubtask(backendId: string, id: string, index: number): void {
    const tasks = this.tasks(backendId);
    const task = tasks.find((item) => item.id === id && !item.deletedAt);
    if (!task?.parentId) return;
    const siblings = kanbanSubtasks(tasks, task.parentId).filter((item) => item.id !== id);
    siblings.splice(Math.max(0, Math.min(index, siblings.length)), 0, task);
    const orders = new Map(siblings.map((item, order) => [item.id, order]));
    const now = this.now();
    this.update(backendId, (item) => {
      const order = orders.get(item.id);
      return order === undefined || order === item.sortOrder ? item : { ...item, sortOrder: order, updatedAt: now };
    });
  }

  /**
   * Moves tasks into the target workspace status group at `index`,
   * compacting `sortOrder` for every touched group so the manual order
   * survives sync. Subtasks follow their parent to another workspace.
   */
  move(backendId: string, ids: string[], target: { workspaceId: string; status: KanbanTaskStatus; index: number }): void {
    const tasks = this.tasks(backendId);
    const movingIds = new Set(ids);
    const moving = ids
      .map((id) => tasks.find((task) => task.id === id && !task.deletedAt))
      .filter((task): task is KanbanTask => Boolean(task));
    if (!moving.length || !target.workspaceId || !kanbanTaskStatuses.includes(target.status)) return;
    const now = this.now();
    const moved = moving.map((task) => ({ ...task, workspaceId: target.workspaceId, status: target.status, updatedAt: now }));
    const orderedGroup = (workspaceId: string, status: KanbanTaskStatus) => tasks
      .filter((task) => task.workspaceId === workspaceId && task.status === status && !task.deletedAt && !task.parentId && !movingIds.has(task.id))
      .sort(compareKanbanTasks);

    const groups = new Map<string, KanbanTask[]>();
    const groupKey = (workspaceId: string, status: KanbanTaskStatus) => `${workspaceId}\n${status}`;
    const group = (workspaceId: string, status: KanbanTaskStatus) => {
      const key = groupKey(workspaceId, status);
      let items = groups.get(key);
      if (!items) {
        items = orderedGroup(workspaceId, status);
        groups.set(key, items);
      }
      return items;
    };
    const targetKey = groupKey(target.workspaceId, target.status);
    for (const task of moving) {
      if (groupKey(task.workspaceId, task.status) !== targetKey) group(task.workspaceId, task.status);
    }
    const targetItems = group(target.workspaceId, target.status);
    targetItems.splice(Math.max(0, Math.min(target.index, targetItems.length)), 0, ...moved);
    const patches = new Map<string, KanbanTask>();
    for (const items of groups.values()) {
      items.forEach((task, index) => patches.set(task.id, { ...task, sortOrder: index }));
    }
    for (const task of tasks) {
      if (task.parentId && movingIds.has(task.parentId) && !task.deletedAt && task.workspaceId !== target.workspaceId) {
        patches.set(task.id, { ...task, workspaceId: target.workspaceId, updatedAt: now });
      }
    }
    this.commit(backendId, tasks.map((task) => patches.get(task.id) ?? task));
  }

  /** Moves a board task one place up (-1) or down (+1) within its workspace status group. */
  shift(backendId: string, id: string, delta: -1 | 1): void {
    const tasks = this.tasks(backendId);
    const task = tasks.find((item) => item.id === id && !item.deletedAt);
    if (!task) return;
    if (task.parentId) {
      const index = kanbanSubtasks(tasks, task.parentId).findIndex((item) => item.id === id);
      if (index + delta >= 0) this.moveSubtask(backendId, id, index + delta);
      return;
    }
    const group = kanbanTasksForWorkspace(tasks, task.workspaceId).filter((item) => item.status === task.status);
    const index = group.findIndex((item) => item.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= group.length) return;
    this.move(backendId, [id], { workspaceId: task.workspaceId, status: task.status, index: target });
  }

  private withConversations(task: KanbanTask, conversationIds: string[]): KanbanTask {
    const next: KanbanTask = { ...task, updatedAt: this.now() };
    if (conversationIds.length) {
      next.conversationIds = conversationIds;
      // Mirror the first id for older clients that only read `conversationId`.
      next.conversationId = conversationIds[0];
    } else {
      delete next.conversationIds;
      delete next.conversationId;
    }
    return next;
  }

  attachConversation(backendId: string, id: string, conversationId: string): void {
    if (!conversationId) return;
    this.update(backendId, (task) => {
      if (task.id !== id || task.deletedAt) return task;
      const ids = kanbanTaskConversationIds(task);
      return ids.includes(conversationId) ? task : this.withConversations(task, [...ids, conversationId]);
    });
  }

  /** Replaces `fromId` with `toId` across all tasks on `backendId` (used when switching agent on an empty scheduled conversation). */
  replaceConversation(backendId: string, fromId: string, toId: string): void {
    if (!fromId || !toId || fromId === toId) return;
    this.update(backendId, (task) => {
      if (task.deletedAt) return task;
      const ids = kanbanTaskConversationIds(task);
      if (!ids.includes(fromId)) return task;
      return this.withConversations(task, [...new Set(ids.map((item) => (item === fromId ? toId : item)))]);
    });
  }

  detachConversation(backendId: string, id: string, conversationId: string): void {
    this.update(backendId, (task) => {
      if (task.id !== id || task.deletedAt) return task;
      const ids = kanbanTaskConversationIds(task);
      return ids.includes(conversationId) ? this.withConversations(task, ids.filter((item) => item !== conversationId)) : task;
    });
  }

  setConversations(backendId: string, id: string, conversationIds: string[]): void {
    const unique = [...new Set(conversationIds.filter(Boolean))];
    this.update(backendId, (task) => {
      if (task.id !== id || task.deletedAt) return task;
      const current = kanbanTaskConversationIds(task);
      if (current.length === unique.length && current.every((item, index) => item === unique[index])) return task;
      return this.withConversations(task, unique);
    });
  }

  /** Cancels a pending schedule. It stays on the task as `cancelled`: a dropped field would read as a client that does not know schedules. */
  cancelSchedule(backendId: string, id: string): void {
    this.update(backendId, (task) => (
      task.id === id && !task.deletedAt && task.schedule?.status === 'pending'
        ? { ...task, schedule: { ...task.schedule, status: 'cancelled' }, updatedAt: this.now() }
        : task
    ));
  }

  /** Deletes a task with its subtasks (as tombstones); deleting a subtask updates the parent's rolled-up status. */
  remove(backendId: string, id: string): void {
    const now = this.now();
    const parentId = this.tasks(backendId).find((task) => task.id === id)?.parentId;
    this.update(backendId, (task) => (
      (task.id === id || task.parentId === id) && !task.deletedAt ? { ...task, deletedAt: now, updatedAt: now } : task
    ));
    if (parentId) this.rollUpParentStatus(backendId, parentId);
  }
}
