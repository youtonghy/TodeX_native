import { memo, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { useLocale, useT } from '../../i18n';
import { isoDay, monthGrid, taskCalendarEvents, undatedCount, type CalendarEntry, type CalendarTone, type PlanTask } from '../../session/planCalendar';
import { Icon, iconSource } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { Text } from '../text';
import { monthTitle, weekdayNames } from './calendar-format';

/** A day shows this many entries; more show the first two and "+N more" (the desktop grid's limits). */
const MAX_VISIBLE = 3;
const OVERFLOW_VISIBLE = 2;
const NO_ENTRIES: CalendarEntry[] = [];

const TONE_CHIP: Record<CalendarTone, string> = {
  done: 'bg-success/15',
  late: 'bg-destructive/15',
  running: 'bg-warning/15',
  planned: 'bg-primary/15',
};
const TONE_DOT: Record<CalendarTone, string> = {
  done: 'bg-success',
  late: 'bg-destructive',
  running: 'bg-warning',
  planned: 'bg-primary',
};

/** One day of the grid: its number and up to three entries; tapping it picks the day. */
const DayCell = memo(function DayCell({ day, label, entries, inMonth, isToday, selected, onPick }: {
  day: string;
  label: string;
  entries: readonly CalendarEntry[];
  inMonth: boolean;
  isToday: boolean;
  selected: boolean;
  onPick: (day: string) => void;
}) {
  const t = useT();
  const overflow = entries.length > MAX_VISIBLE;
  const visible = overflow ? entries.slice(0, OVERFLOW_VISIBLE) : entries;
  return (
    <Pressable
      onPress={() => onPick(day)}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={entries.length ? `${day}, ${t('kanban.calendarDayTasks', { date: day })}` : day}
      className={`min-h-20 flex-1 gap-0.5 overflow-hidden rounded-lg p-0.5 ${inMonth ? 'bg-surface' : 'bg-surface/40'} ${selected ? 'border border-primary' : 'border border-transparent'}`}
    >
      <View className={`h-5 min-w-5 items-center justify-center self-start rounded-full px-1 ${isToday ? 'bg-primary' : ''}`}>
        <Text size="xs" className={`font-medium tabular-nums ${isToday ? 'text-on-primary' : inMonth ? 'text-foreground' : 'text-muted'}`}>{label}</Text>
      </View>
      {visible.map((entry) => (
        <View key={entry.key} className={`flex-row items-center gap-0.5 rounded px-0.5 ${TONE_CHIP[entry.tone]}`}>
          <View className={`h-1.5 w-1.5 rounded-full ${TONE_DOT[entry.tone]}`} />
          <Text size="xs" numberOfLines={1} className={`shrink text-[10px] leading-4 ${entry.done ? 'text-muted line-through' : 'text-foreground'}`}>{entry.title}</Text>
        </View>
      ))}
      {overflow ? (
        <Text size="xs" numberOfLines={1} className="px-0.5 text-[10px] leading-4 text-muted">{t('kanban.calendarMore', { count: entries.length - visible.length })}</Text>
      ) : null}
    </Pressable>
  );
});

/**
 * The plan's month calendar, after the desktop's `TaskCalendar` (BoardUI
 * month grid): six weeks, Monday first, each day with up to three tasks
 * (schedules at their time, every day of a date range all day) or two and
 * "+N more". Tapping a day lists all of its tasks below the grid, each
 * opening its task, with a button adding a task due that day. The month and
 * the picked day are the screen's (`month`, `selected`), so jumping to a
 * date moves both.
 */
export function PlanMonth({ tasks, year, month, selected, onSelect, onOpenTask, onAdd, bottomInset }: {
  tasks: readonly PlanTask[];
  year: number;
  /** 0-based. */
  month: number;
  /** The picked day (`YYYY-MM-DD`), or ''. */
  selected: string;
  onSelect: (day: string) => void;
  onOpenTask: (backendId: string, taskId: string) => void;
  onAdd: (dueDate: string) => void;
  bottomInset: number;
}) {
  const t = useT();
  const locale = useLocale();
  // The calendar's colours follow today's date; a day change while open is picked up on the next render.
  const [now] = useState(() => new Date());
  const today = isoDay(now);
  const events = useMemo(() => taskCalendarEvents(tasks, now), [tasks, now]);
  const undated = useMemo(() => undatedCount(tasks), [tasks]);
  const grid = useMemo(() => monthGrid(year, month), [year, month]);
  const weeks = useMemo(() => Array.from({ length: 6 }, (_, week) => grid.slice(week * 7, week * 7 + 7)), [grid]);
  const picked = selected ? events[selected] ?? NO_ENTRIES : NO_ENTRIES;

  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-3 px-3 pt-1" contentContainerStyle={{ paddingBottom: bottomInset + 24 }}>
      <View accessibilityLabel={t('kanban.calendarAria', { month: monthTitle(year, month, locale) })} className="gap-1">
        <View className="flex-row gap-1">
          {weekdayNames(locale).map((name) => (
            <Text key={name} size="xs" className="flex-1 text-center text-muted">{name}</Text>
          ))}
        </View>
        {weeks.map((days) => (
          <View key={isoDay(days[0] ?? new Date(year, month, 1))} className="flex-row gap-1">
            {days.map((date) => {
              const day = isoDay(date);
              return (
                <DayCell
                  key={day}
                  day={day}
                  label={String(date.getDate())}
                  entries={events[day] ?? NO_ENTRIES}
                  inMonth={date.getMonth() === month}
                  isToday={day === today}
                  selected={day === selected}
                  onPick={onSelect}
                />
              );
            })}
          </View>
        ))}
      </View>
      {undated ? <Text size="xs" className="text-muted">{t('kanban.calendarUndated', { count: undated })}</Text> : null}
      {selected ? (
        <View className="gap-2">
          <View className="flex-row items-center gap-2">
            <Text size="sm" className="flex-1 font-semibold text-foreground">{t('kanban.calendarDayTasks', { date: selected })}</Text>
            <Button size="sm" variant="ghost" accessibilityLabel={t('kanban.calendarAdd', { date: selected })} onPress={() => onAdd(selected)} startIcon={iconSource('add')}>{t('kanban.newTask')}</Button>
          </View>
          {picked.length ? (
            <ListGroup>
              {picked.map((entry) => (
                <ListGroupItem
                  truncate
                  key={entry.key}
                  prefix={<View className={`h-2.5 w-2.5 rounded-full ${TONE_DOT[entry.tone]}`} />}
                  title={entry.title}
                  titleClassName={entry.done ? 'text-muted line-through' : undefined}
                  description={entry.time ?? t('kanban.agendaAllDay')}
                  onPress={() => onOpenTask(entry.backendId, entry.taskId)}
                  accessibilityLabel={t('kanban.openTask', { title: entry.title })}
                  suffix={<Icon name="chevron-forward" size={16} className="text-muted" />}
                />
              ))}
            </ListGroup>
          ) : (
            <Text size="sm" className="text-muted">{t('kanban.calendarDayEmpty')}</Text>
          )}
        </View>
      ) : null}
    </ScrollView>
  );
}
