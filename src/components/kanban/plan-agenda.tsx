import { parseConversationSchedule } from '@todex/protocol/v2';
import { useEffect, useMemo, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AgendaScreen, type AgendaDay, type AgendaEvent, type AgendaScreenCopy } from '@todex/beui/premium/screens/agenda-screen';
import { useLocale, useT } from '../../i18n';
import { conversationList } from '../../session';
import { planAgenda, type AgendaItem } from '../../session/planAgenda';
import { addDays, isoDay, type PlanTask } from '../../session/planCalendar';
import { useThemeColors } from '../use-theme-colors';
import { monthTitle, weekdayNames } from './calendar-format';
import { usePlanConversations } from './use-plan-data';

const MINUTE = 60_000;
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * The plan's week on beUI Pro's agenda: every day of a task's date range
 * (all day, its due date marked), pending schedules and the backends'
 * scheduled conversations at their time. `start` is the week's Monday; a week
 * without today has no "now" line. A row opens its task or conversation; +
 * adds a task due on the day shown.
 */
export function PlanAgenda({ tasks, backendIds, start, onOpenTask, onOpenConversation, onAdd }: {
  tasks: readonly PlanTask[];
  /** Backends whose scheduled conversations show. */
  backendIds: readonly string[];
  start: Date;
  onOpenTask: (backendId: string, taskId: string) => void;
  onOpenConversation: (backendId: string, conversationId: string) => void;
  /** Adds a task due on that day (`YYYY-MM-DD`). */
  onAdd: (dueDate: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const conversations = usePlanConversations(backendIds);
  const [due, scheduled, conversationColor, range] = useThemeColors(['warning', 'primary', 'success', 'muted']);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);
  const scheduledConversations = useMemo(() => conversations.filter((item) => item.manifest.schedule), [conversations]);
  // Scheduled conversations show their titles (decrypted only once shown).
  useEffect(() => {
    for (const item of scheduledConversations) conversationList.wantTitles(item.backendId, [item.id]);
  }, [scheduledConversations]);
  const startTime = start.getTime();
  const items = useMemo(() => planAgenda(tasks, scheduledConversations.flatMap((item) => {
    const schedule = parseConversationSchedule(item.manifest.schedule);
    return schedule ? [{ backendId: item.backendId, conversationId: item.id, title: item.title || t('chat.untitledConversation'), at: schedule.at }] : [];
  }), new Date(startTime)), [tasks, scheduledConversations, startTime, t]);
  const dates = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(new Date(startTime), index)), [startTime]);
  const todayKey = isoDay(new Date(now));
  const today = dates.findIndex((date) => isoDay(date) === todayKey);
  const weekdays = weekdayNames(locale);
  const days: AgendaDay[] = dates.map((date, index) => ({
    weekday: weekdays[index] ?? '',
    date: date.getDate(),
    title: index === today ? t('kanban.calendarToday') : `${weekdays[index] ?? ''} ${isoDay(date)}`,
  }));
  const events: AgendaEvent[] = items.map((item: AgendaItem) => ({
    id: item.id,
    day: item.day,
    title: item.title,
    start: item.minutes === null ? t('kanban.agendaAllDay') : clock(item.minutes),
    end: '',
    startMinutes: item.minutes ?? 0,
    endMinutes: item.minutes === null ? 24 * 60 : item.minutes,
    color: item.type === 'due' ? due : item.type === 'range' ? range : item.type === 'taskSchedule' ? scheduled : conversationColor,
    badge: item.type === 'due' ? t('kanban.agendaDue') : item.type === 'range' ? item.range ?? t('kanban.dateRange') : t('kanban.agendaScheduled'),
  }));
  const current = new Date(now);
  // The month the week mostly falls in (its Thursday's).
  const thursday = dates[3] ?? new Date(startTime);
  const copy: AgendaScreenCopy = {
    title: t('sidebar.kanban'),
    month: monthTitle(thursday.getFullYear(), thursday.getMonth(), locale),
    year: '',
    today: t('kanban.calendarToday'),
    events: t('kanban.agendaItems', { count: '{count}' }),
    oneEvent: t('kanban.agendaOne'),
    add: t('kanban.newTask'),
    free: t('kanban.agendaFree'),
    now: '',
    more: '+{count}',
    dayLabel: t('kanban.agendaDayLabel', { weekday: '{weekday}', date: '{date}', count: '{count}' }),
  };
  return (
    <AgendaScreen
      // Another week opens on its first day (or today) again.
      key={startTime}
      days={days}
      events={events}
      today={today}
      now={current.getHours() * 60 + current.getMinutes()}
      nowLabel={clock(current.getHours() * 60 + current.getMinutes())}
      copy={copy}
      onEvent={(event) => {
        const item = items.find((entry) => entry.id === event.id);
        if (!item) return;
        if (item.source.kind === 'task') onOpenTask(item.source.backendId, item.source.taskId);
        else onOpenConversation(item.source.backendId, item.source.conversationId);
      }}
      onAdd={(day) => onAdd(isoDay(dates[day] ?? dates[Math.max(0, today)] ?? new Date(startTime)))}
      bottomInset={insets.bottom}
    />
  );
}
