import { formatTaskDates, isoDay, shortDay, taskRangeDays, type PlanTask } from './planCalendar';

export type AgendaItemSource =
  | { kind: 'task'; backendId: string; taskId: string }
  | { kind: 'conversation'; backendId: string; conversationId: string };

export type AgendaItem = {
  id: string;
  /** Index into the week's days (0 = Monday). */
  day: number;
  title: string;
  /** Minutes from midnight; a due date or a day of a date range is the whole day (null). */
  minutes: number | null;
  /** `range` is a day of a task's date range before its due date. */
  type: 'due' | 'range' | 'taskSchedule' | 'conversationSchedule';
  /** For `range`: the whole range, `MM-DD – MM-DD`. */
  range?: string;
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
 * The plan's agenda for the week starting \`start\` (a Monday): every day of
 * a task's date range (its due date marked as such, all day), tasks' pending
 * schedules and scheduled conversations at their time. Task schedules are
 * wall-clock times in the backend's zone and show as written; conversation
 * schedules are instants, shown in this device's zone. Ordered by day, then
 * time with all-day items first.
 */
export function planAgenda(tasks: readonly PlanTask[], conversations: readonly ScheduledConversation[], start: Date): AgendaItem[] {
  const items: AgendaItem[] = [];
  const first = isoDay(start);
  const last = isoDay(new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6));
  for (const { backendId, task } of tasks) {
    if (task.deletedAt) continue;
    const source: AgendaItemSource = { kind: 'task', backendId, taskId: task.id };
    // Only the days inside the week; a range past it is cut, not walked.
    const range = task.dueDate && task.dueDate >= first && (task.startDate ?? task.dueDate) <= last ? taskRangeDays(task) : [];
    for (const date of range) {
      if (date < first || date > last) continue;
      const [year, month, dayOfMonth] = date.split('-').map(Number);
      const day = dayIndex(start, year, month, dayOfMonth);
      if (day < 0) continue;
      if (date === task.dueDate) items.push({ id: `due:${backendId}:${task.id}`, day, title: task.title, minutes: null, type: 'due', source });
      else items.push({ id: `range:${backendId}:${task.id}:${date}`, day, title: task.title, minutes: null, type: 'range', range: formatTaskDates(task, shortDay), source });
    }
    const at = task.schedule?.status === 'pending' ? task.schedule.at.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/) : null;
    if (at) {
      const day = dayIndex(start, Number(at[1]), Number(at[2]), Number(at[3]));
      if (day >= 0) items.push({ id: `schedule:${backendId}:${task.id}`, day, title: task.title, minutes: Number(at[4]) * 60 + Number(at[5]), type: 'taskSchedule', source });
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
