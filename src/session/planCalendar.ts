import type { KanbanTask } from '@todex/protocol/todex';
import type { MessageKey } from '../i18n';
import { isKanbanTaskOverdue } from './kanbanTasks';

/**
 * Date logic of the plan's date ranges and month calendar, ported from the
 * desktop's BoardUI `task-date-range.tsx` and `task-calendar.tsx`. Days are
 * `YYYY-MM-DD` strings in local time, computed by hand (Hermes lacks parts
 * of `Intl`); weeks start on Monday, as the plan's agenda does.
 */

/** A task of one backend (the plan can show every backend's). */
export type PlanTask = { backendId: string; task: KanbanTask };

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad = (value: number) => String(value).padStart(2, '0');

/** `YYYY-MM-DD` of a local date. */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The local midnight of a real `YYYY-MM-DD` day, or null. */
export function parseDay(text: string): Date | null {
  const match = DAY.exec(text);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

/** The day `count` days after `day` (before, when negative). */
export function addDays(day: Date, count: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + count);
}

/** Monday of the week `day` falls in. */
export function mondayOf(day: Date): Date {
  return addDays(new Date(day.getFullYear(), day.getMonth(), day.getDate()), -((day.getDay() + 6) % 7));
}

export type PlanningRange = { id: string; label: MessageKey; startDate: string; dueDate: string };

/** The store's fields for a picked range: a one-day range is just the due date (the desktop's `rangeTaskDates`). */
export function rangeTaskDates(start: Date, end: Date): { startDate: string; dueDate: string } {
  return { startDate: start.getTime() < end.getTime() ? isoDay(start) : '', dueDate: isoDay(end) };
}

/** The desktop's forward-looking quick picks for planning work (`usePlanningPresets`), weeks ending on Sunday. */
export function planningRanges(now: Date): PlanningRange[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrow = addDays(today, 1);
  const range = (id: string, label: MessageKey, start: Date, end: Date): PlanningRange => ({ id, label, ...rangeTaskDates(start, end) });
  return [
    range('today', 'kanban.rangeToday', today, today),
    range('tomorrow', 'kanban.rangeTomorrow', tomorrow, tomorrow),
    range('thisWeek', 'kanban.rangeThisWeek', today, addDays(mondayOf(today), 6)),
    range('next7Days', 'kanban.rangeNext7Days', today, addDays(today, 6)),
    range('thisMonth', 'kanban.rangeThisMonth', today, new Date(today.getFullYear(), today.getMonth() + 1, 0)),
    range('nextMonth', 'kanban.rangeNextMonth', new Date(today.getFullYear(), today.getMonth() + 1, 1), new Date(today.getFullYear(), today.getMonth() + 2, 0)),
  ];
}

/** "start – due", or just the due date, through `format` (the desktop's `formatTaskDates`). */
export function formatTaskDates(dates: Pick<KanbanTask, 'startDate' | 'dueDate'>, format: (date: string) => string = (date) => date): string {
  if (!dates.dueDate) return '';
  return dates.startDate ? `${format(dates.startDate)} – ${format(dates.dueDate)}` : format(dates.dueDate);
}

/** `MM-DD` of a `YYYY-MM-DD` day, for tight places (a card, an agenda badge). */
export function shortDay(day: string): string {
  return DAY.test(day) ? day.slice(5) : day;
}

/** Days a range covers, both ends included (1 for a lone due date, 0 without dates). */
export function rangeDayCount(dates: Pick<KanbanTask, 'startDate' | 'dueDate'>): number {
  const end = dates.dueDate ? parseDay(dates.dueDate) : null;
  if (!end) return 0;
  const start = dates.startDate ? parseDay(dates.startDate) : null;
  return start ? Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1 : 1;
}

/**
 * Longest date range drawn day by day; a longer one shows on its last
 * `MAX_RANGE_DAYS` days only, so a mistyped year cannot flood the calendar.
 */
export const MAX_RANGE_DAYS = 366;

/** Every `YYYY-MM-DD` from the task's start (or due) date to its due date. */
export function taskRangeDays(task: Pick<KanbanTask, 'startDate' | 'dueDate'>): string[] {
  const end = task.dueDate ? parseDay(task.dueDate) : null;
  if (!end) return [];
  const floor = addDays(end, -(MAX_RANGE_DAYS - 1));
  const from = task.startDate ? parseDay(task.startDate) : null;
  let day = from && from.getTime() > floor.getTime() ? from : from ? floor : end;
  const days: string[] = [];
  for (; day.getTime() <= end.getTime(); day = addDays(day, 1)) days.push(isoDay(day));
  return days;
}

/** The 42 days (six weeks, Monday first) a month's grid shows; `month` is 0-based. */
export function monthGrid(year: number, month: number): Date[] {
  const first = mondayOf(new Date(year, month, 1));
  return Array.from({ length: 42 }, (_, index) => addDays(first, index));
}

/** The tint a task reads in on the calendar (the desktop's `taskColor`): finished, late or failed, running, else planned. */
export type CalendarTone = 'done' | 'late' | 'running' | 'planned';

export type CalendarEntry = {
  /** Unique within its day. */
  key: string;
  backendId: string;
  taskId: string;
  title: string;
  /** `HH:mm` of a schedule; all-day entries have none. */
  time?: string;
  tone: CalendarTone;
  done: boolean;
};

function calendarTone(task: KanbanTask, now: Date): CalendarTone {
  if (task.status === 'done') return 'done';
  if (isKanbanTaskOverdue(task, now) || task.schedule?.status === 'failed') return 'late';
  if (task.status === 'in-progress') return 'running';
  return 'planned';
}

/**
 * Calendar entries per day (the desktop's `taskCalendarEvents`): a task shows
 * on its schedule's day (timed) and on every day of its date range (all day),
 * once on a day both fall on. All-day entries come first, then by time and title.
 */
export function taskCalendarEvents(tasks: readonly PlanTask[], now: Date = new Date()): Record<string, CalendarEntry[]> {
  const days: Record<string, CalendarEntry[]> = {};
  const push = (day: string, entry: CalendarEntry) => (days[day] ??= []).push(entry);
  for (const { backendId, task } of tasks) {
    if (task.deletedAt) continue;
    const base = { key: `${backendId}\n${task.id}`, backendId, taskId: task.id, title: task.title, tone: calendarTone(task, now), done: task.status === 'done' };
    const schedule = task.schedule && task.schedule.status !== 'cancelled' ? task.schedule : undefined;
    const scheduleDay = schedule?.at.slice(0, 10);
    if (schedule && scheduleDay) {
      const time = schedule.at.slice(11, 16);
      push(scheduleDay, { ...base, ...(time ? { time } : {}) });
    }
    for (const day of taskRangeDays(task)) if (day !== scheduleDay) push(day, base);
  }
  for (const entries of Object.values(days)) {
    entries.sort((a, b) => (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title));
  }
  return days;
}

/** Tasks the calendar cannot place: no dates and no live schedule (the desktop's undated count). */
export function undatedCount(tasks: readonly PlanTask[]): number {
  return tasks.filter(({ task }) => !task.deletedAt && !task.dueDate && (!task.schedule || task.schedule.status === 'cancelled')).length;
}
