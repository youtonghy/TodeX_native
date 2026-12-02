import { t, type MessageKey } from '../../i18n';
import { NONE_WORKSPACE_ID, orderedWorkspaces, type BackendConversations, type ConversationItem, type WorkspaceItem } from '../../session/conversations';
import {
  kanbanTaskConversationIds,
  kanbanTaskStatuses,
  type KanbanTask,
  type KanbanTaskPriority,
  type KanbanTaskSchedule,
  type KanbanTaskStatus,
} from '../../session/kanbanTasks';
import type { PlanTask } from '../../session/planCalendar';
import type { TagTone } from '../tag';

/**
 * Data side of the plan board, after the desktop's `project-board-data.ts`:
 * columns are task statuses; inside a column, tasks follow the sidebar's
 * workspace order, then their manual order within the workspace.
 */

export type BoardSort = 'manual' | 'priority' | 'title' | 'due';
/** A column's tasks carry their backend: the plan can show every backend's. */
export type BoardColumn = { id: KanbanTaskStatus; tasks: PlanTask[] };
export type WorkspaceTasks = { workspace: WorkspaceItem; tasks: KanbanTask[] };

/** A workspace across backends (ids are only unique per backend). */
export function workspaceKey(backendId: string, workspaceId: string): string {
  return `${backendId}\n${workspaceId}`;
}

/**
 * Same-named workspaces on different backends carry the backend's name, as
 * in the desktop's sidebar and KanbanPanel.
 */
export function labelWorkspaces(workspaces: readonly WorkspaceItem[], backendName: (backendId: string) => string | undefined): WorkspaceItem[] {
  const seen = new Map<string, number>();
  for (const workspace of workspaces) seen.set(workspace.name, (seen.get(workspace.name) ?? 0) + 1);
  return workspaces.map((workspace) => {
    const backend = backendName(workspace.backendId);
    return (seen.get(workspace.name) ?? 0) > 1 && backend ? { ...workspace, name: `${workspace.name} · ${backend}` } : workspace;
  });
}

export const BOARD_SORTS: readonly { id: BoardSort; label: MessageKey }[] = [
  { id: 'manual', label: 'kanban.sortManual' },
  { id: 'priority', label: 'kanban.sortPriority' },
  { id: 'title', label: 'kanban.sortTitle' },
  { id: 'due', label: 'kanban.sortDue' },
];

export const STATUS_LABEL: Record<KanbanTaskStatus, MessageKey> = {
  planned: 'kanban.statusPlanned',
  'in-progress': 'kanban.statusInProgress',
  done: 'kanban.statusDone',
};

export const PRIORITY_LABEL: Record<KanbanTaskPriority, MessageKey> = {
  low: 'kanban.priorityLow',
  medium: 'kanban.priorityMedium',
  high: 'kanban.priorityHigh',
  urgent: 'kanban.priorityUrgent',
};

/** The desktop's chip colours (blue, yellow, orange, rose) in the theme's tones. */
export const PRIORITY_TONE: Record<KanbanTaskPriority, TagTone> = {
  low: 'default',
  medium: 'accent',
  high: 'warning',
  urgent: 'danger',
};

const PRIORITY_RANK: Record<KanbanTaskPriority, number> = { urgent: 0, high: 1, medium: 2, low: 3 };

/** Workspaces that can hold tasks, in sidebar order: the built-in "None" cannot. */
export function boardWorkspaces(data: BackendConversations | undefined): WorkspaceItem[] {
  return data ? orderedWorkspaces(data).filter((workspace) => workspace.id !== NONE_WORKSPACE_ID) : [];
}

/** Columns in status order, each holding the matching tasks of every workspace in sidebar order. */
export function buildBoardColumns(groups: readonly WorkspaceTasks[], sort: BoardSort): BoardColumn[] {
  return kanbanTaskStatuses.map((status) => {
    const tasks = groups.flatMap((group) => group.tasks
      .filter((task) => task.status === status)
      .map((task): PlanTask => ({ backendId: group.workspace.backendId, task })));
    if (sort === 'title') tasks.sort((a, b) => a.task.title.localeCompare(b.task.title));
    else if (sort === 'priority') tasks.sort((a, b) => (a.task.priority ? PRIORITY_RANK[a.task.priority] : 4) - (b.task.priority ? PRIORITY_RANK[b.task.priority] : 4));
    else if (sort === 'due') tasks.sort((a, b) => (a.task.dueDate ?? '9999').localeCompare(b.task.dueDate ?? '9999'));
    return { id: status, tasks };
  });
}

/** The schedule's one-line summary, or null once it was cancelled (the desktop's `useScheduleText`). */
export function scheduleText(schedule: KanbanTaskSchedule | undefined): string | null {
  if (!schedule || schedule.status === 'cancelled') return null;
  const at = schedule.at.replace('T', ' ');
  const action = schedule.action === 'start' ? t('kanban.scheduleStart') : t('kanban.scheduleSend');
  if (schedule.status === 'pending') return t('kanban.schedulePending', { at, action });
  if (schedule.status === 'running') return t('kanban.scheduleRunning');
  if (schedule.status === 'done') return t(schedule.turnId || schedule.action === 'start' ? 'kanban.scheduleDone' : 'kanban.scheduleQueued', { at });
  return t('kanban.scheduleFailed', { error: schedule.error ?? '' });
}

/** Text colour per schedule state: failures read as errors, finished runs recede. */
export function scheduleTone(schedule: KanbanTaskSchedule): string {
  return schedule.status === 'failed' ? 'text-destructive' : schedule.status === 'done' ? 'text-muted' : 'text-primary';
}

/** YYYY-MM-DD in local time. */
export function localDate(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** A real calendar day as YYYY-MM-DD (or empty). */
export function validDueDate(text: string): boolean {
  if (!text) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * The task's linked conversations that still exist, and how many links are
 * stale. Links hold backend conversation ids (a draft is linked once its
 * first message created it). Until the list loaded nothing counts as stale.
 */
export function linkedConversations(task: KanbanTask, data: BackendConversations | undefined): { linked: ConversationItem[]; stale: number } {
  const linked: ConversationItem[] = [];
  let stale = 0;
  for (const id of kanbanTaskConversationIds(task)) {
    const conversation = data?.conversations.find((item) => item.id === id);
    if (conversation) linked.push(conversation);
    // A conversation a schedule just started may not be listed yet.
    else if (data?.loadedAt && id !== task.schedule?.resultConversationId) stale += 1;
  }
  return { linked, stale };
}

/** Linked ids worth keeping when clearing stale links (the desktop's `keptTaskConversationIds`). */
export function keptConversationIds(task: KanbanTask, data: BackendConversations | undefined): string[] {
  const pending = task.schedule?.resultConversationId;
  return kanbanTaskConversationIds(task).filter((id) => id === pending || data?.conversations.some((item) => item.id === id));
}
