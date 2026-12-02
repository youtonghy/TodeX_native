import type { KanbanTask } from '@todex/protocol/todex';
import { planAgenda, weekStart } from './planAgenda';
import type { PlanTask } from './planCalendar';

const task = (id: string, extra: Partial<KanbanTask> = {}): PlanTask => ({
  backendId: 'b', task: { id, workspaceId: 'w', title: id, status: 'planned', createdAt: 0, updatedAt: 0, ...extra },
});

// Wednesday, 18 November 2026, 10:00 local.
const now = new Date(2026, 10, 18, 10).getTime();

test('the week starts on Monday', () => {
  expect(weekStart(now)).toEqual(new Date(2026, 10, 16));
  expect(weekStart(new Date(2026, 10, 22, 23).getTime())).toEqual(new Date(2026, 10, 16));
});

test('due dates, pending task schedules and scheduled conversations of the week, by day then time', () => {
  const items = planAgenda([
    task('due-wed', { dueDate: '2026-11-18' }),
    task('due-next-week', { dueDate: '2026-11-23' }),
    task('deleted', { dueDate: '2026-11-18', deletedAt: 1 }),
    task('scheduled', { schedule: { id: 's', at: '2026-11-18T09:30', action: 'start', text: 'go', status: 'pending' } }),
    task('done-schedule', { schedule: { id: 'd', at: '2026-11-18T08:00', action: 'start', text: 'go', status: 'done' } }),
  ], [
    { backendId: 'b', conversationId: 'c1', title: 'nightly', at: new Date(2026, 10, 16, 22, 15).toISOString() },
    { backendId: 'b', conversationId: 'c2', title: 'later', at: new Date(2026, 11, 1).toISOString() },
  ], weekStart(now));
  expect(items.map((item) => [item.title, item.day, item.minutes, item.type])).toEqual([
    ['nightly', 0, 22 * 60 + 15, 'conversationSchedule'],
    ['due-wed', 2, null, 'due'],
    ['scheduled', 2, 9 * 60 + 30, 'taskSchedule'],
  ]);
  expect(items[0].source).toEqual({ kind: 'conversation', backendId: 'b', conversationId: 'c1' });
});

test('a date range shows on each of its days inside the week, the due date marked', () => {
  const items = planAgenda([
    task('range', { startDate: '2026-11-13', dueDate: '2026-11-17' }),
    task('across', { startDate: '2026-11-21', dueDate: '2026-11-30' }),
    { backendId: 'other', task: { id: 'range', workspaceId: 'w', title: 'other backend', status: 'planned', createdAt: 0, updatedAt: 0, dueDate: '2026-11-16' } },
  ], [], weekStart(now));
  expect(items.map((item) => [item.title, item.day, item.type, item.range ?? ''])).toEqual([
    ['range', 0, 'range', '11-13 – 11-17'],
    ['other backend', 0, 'due', ''],
    ['range', 1, 'due', ''],
    ['across', 5, 'range', '11-21 – 11-30'],
    ['across', 6, 'range', '11-21 – 11-30'],
  ]);
  // Ids stay unique across backends sharing a task id.
  expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
  expect(items[1].source).toEqual({ kind: 'task', backendId: 'other', taskId: 'range' });
});

test('another week', () => {
  const items = planAgenda([task('next', { dueDate: '2026-11-25' })], [], new Date(2026, 10, 23));
  expect(items.map((item) => [item.title, item.day])).toEqual([['next', 2]]);
});
