import type { KanbanTask } from '@todex/protocol/todex';
import {
  MAX_RANGE_DAYS,
  formatTaskDates,
  isoDay,
  monthGrid,
  parseDay,
  planningRanges,
  rangeDayCount,
  rangeTaskDates,
  shortDay,
  taskCalendarEvents,
  taskRangeDays,
  undatedCount,
  type PlanTask,
} from './planCalendar';

const task = (id: string, extra: Partial<KanbanTask> = {}): PlanTask => ({
  backendId: 'b', task: { id, workspaceId: 'w', title: id, status: 'planned', createdAt: 0, updatedAt: 0, ...extra },
});

test('days parse only when real', () => {
  expect(parseDay('2026-02-29')).toBeNull();
  expect(parseDay('2028-02-29')).toEqual(new Date(2028, 1, 29));
  expect(parseDay('2026-1-01')).toBeNull();
  expect(isoDay(new Date(2026, 0, 5))).toBe('2026-01-05');
});

test('the quick ranges from a Wednesday', () => {
  const ranges = planningRanges(new Date(2026, 11, 2, 15));
  expect(ranges.map((range) => [range.id, range.startDate, range.dueDate])).toEqual([
    ['today', '', '2026-12-02'],
    ['tomorrow', '', '2026-12-03'],
    ['thisWeek', '2026-12-02', '2026-12-06'],
    ['next7Days', '2026-12-02', '2026-12-08'],
    ['thisMonth', '2026-12-02', '2026-12-31'],
    ['nextMonth', '2027-01-01', '2027-01-31'],
  ]);
  // On a Sunday "this week" is that day alone.
  expect(planningRanges(new Date(2026, 11, 6)).find((range) => range.id === 'thisWeek')).toMatchObject({ startDate: '', dueDate: '2026-12-06' });
});

test('ranges format, count and expand', () => {
  expect(rangeTaskDates(new Date(2026, 0, 1), new Date(2026, 0, 1))).toEqual({ startDate: '', dueDate: '2026-01-01' });
  expect(formatTaskDates({ startDate: '2026-12-01', dueDate: '2026-12-05' }, shortDay)).toBe('12-01 – 12-05');
  expect(formatTaskDates({ dueDate: '2026-12-05' })).toBe('2026-12-05');
  expect(formatTaskDates({})).toBe('');
  expect(rangeDayCount({ startDate: '2026-12-30', dueDate: '2027-01-02' })).toBe(4);
  expect(rangeDayCount({ dueDate: '2027-01-02' })).toBe(1);
  expect(taskRangeDays({ startDate: '2026-12-30', dueDate: '2027-01-01' })).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
  // A mistyped year cannot flood the calendar.
  expect(taskRangeDays({ startDate: '2016-01-01', dueDate: '2026-12-31' })).toHaveLength(MAX_RANGE_DAYS);
});

test('a month grid is six weeks from the Monday on or before the 1st', () => {
  const grid = monthGrid(2026, 11);
  expect(grid).toHaveLength(42);
  expect(isoDay(grid[0])).toBe('2026-11-30');
  expect(isoDay(grid[41])).toBe('2027-01-10');
  expect(isoDay(monthGrid(2026, 5)[0])).toBe('2026-06-01');
});

test('calendar entries: schedules timed, range days all day, once per day', () => {
  const now = new Date(2026, 11, 2);
  const events = taskCalendarEvents([
    task('range', { startDate: '2026-12-01', dueDate: '2026-12-03', schedule: { id: 's', at: '2026-12-02T09:30', action: 'start', text: 'go', status: 'pending' } }),
    task('late', { dueDate: '2026-12-01' }),
    task('done', { dueDate: '2026-12-01', status: 'done' }),
    task('cancelled', { schedule: { id: 'c', at: '2026-12-04T09:30', action: 'start', text: 'go', status: 'cancelled' } }),
    task('gone', { dueDate: '2026-12-01', deletedAt: 1 }),
  ], now);
  expect(Object.keys(events).sort()).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
  expect(events['2026-12-01'].map((entry) => [entry.title, entry.tone])).toEqual([['done', 'done'], ['late', 'late'], ['range', 'planned']]);
  expect(events['2026-12-02']).toEqual([expect.objectContaining({ title: 'range', time: '09:30' })]);
  expect(undatedCount([task('a'), task('b', { dueDate: '2026-12-01' }), task('cancelled', { schedule: { id: 'c', at: '2026-12-04T09:30', action: 'start', text: 'go', status: 'cancelled' } })])).toBe(2);
});
