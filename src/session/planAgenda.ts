import type { KanbanTask } from '@todex/protocol/todex';

export type AgendaItemSource =
  | { kind: 'task'; taskId: string }
  | { kind: 'conversation'; backendId: string; conversationId: string };

export type AgendaItem = {
  id: string;
  /** Index into the week's days (0 = Monday). */
  day: number;
  title: string;
  /** Minutes from midnight; a due date is the whole day (null). */
  minutes: number | null;
  type: 'due' | 'taskSchedule' | 'conversationSchedule';
  source: AgendaItemSource;
};

export type ScheduledConversation = { backendId: string; conversationId: string; title: string; at: string };

/** Monday 00:00 (local) of the week \`now\` falls in. */
export function weekStart(now: number): Date {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return date;
}

/** The day index in the week starting \`start\`, or -1 outside it. */
function dayIndex(start: Date, year: number, month: number, day: number): number {
  const at = new Date(year, month - 1, day).getTime();
  const index = Math.round((at - start.getTime()) / 86_400_000);
  return index >= 0 && index < 7 ? index : -1;
}

/**
 * The plan's agenda for the week of \`now\` (Monday first): tasks due that
 * day (all day), tasks' pending schedules and scheduled conversations at
 * their time. Task schedules are wall-clock times in the backend's zone and
 * show as written; conversation schedules are instants, shown in this
 * device's zone. Ordered by day, then time with all-day items first.
 */
export function planAgenda(tasks: readonly KanbanTask[], conversations: readonly ScheduledConversation[], now: number): AgendaItem[] {
  const start = weekStart(now);
  const items: AgendaItem[] = [];
  for (const task of tasks) {
    if (task.deletedAt) continue;
    const due = task.dueDate?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (due) {
      const day = dayIndex(start, Number(due[1]), Number(due[2]), Number(due[3]));
      if (day >= 0) items.push({ id: `due:${task.id}`, day, title: task.title, minutes: null, type: 'due', source: { kind: 'task', taskId: task.id } });
    }
    const at = task.schedule?.status === 'pending' ? task.schedule.at.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/) : null;
    if (at) {
      const day = dayIndex(start, Number(at[1]), Number(at[2]), Number(at[3]));
      if (day >= 0) items.push({ id: `schedule:${task.id}`, day, title: task.title, minutes: Number(at[4]) * 60 + Number(at[5]), type: 'taskSchedule', source: { kind: 'task', taskId: task.id } });
    }
  }
  for (const conversation of conversations) {
    const at = Date.parse(conversation.at);
    if (!Number.isFinite(at)) continue;
    const date = new Date(at);
    const day = dayIndex(start, date.getFullYear(), date.getMonth() + 1, date.getDate());
    if (day < 0) continue;
    items.push({
      id: `conversation:${conversation.backendId}:${conversation.conversationId}`, day, title: conversation.title,
      minutes: date.getHours() * 60 + date.getMinutes(), type: 'conversationSchedule',
      source: { kind: 'conversation', backendId: conversation.backendId, conversationId: conversation.conversationId },
    });
  }
  return items.sort((a, b) => a.day - b.day || (a.minutes ?? -1) - (b.minutes ?? -1));
}
