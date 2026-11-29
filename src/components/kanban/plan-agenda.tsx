import { parseConversationSchedule } from '@todex/protocol/v2';
import { useEffect, useMemo, useState } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AgendaScreen, type AgendaDay, type AgendaEvent, type AgendaScreenCopy } from '@todex/beui/premium/screens/agenda-screen';
import { useLocale, useT } from '../../i18n';
import { conversationList } from '../../session';
import type { ConversationItem } from '../../session/conversations';
import type { KanbanTask } from '../../session/kanbanTasks';
import { planAgenda, weekStart, type AgendaItem } from '../../session/planAgenda';
import { useThemeColors } from '../use-theme-colors';

const MINUTE = 60_000;
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/**
 * The plan's week on beUI Pro's agenda: tasks due each day (all day), their
 * pending schedules and the backend's scheduled conversations at their time.
 * A row opens its task or conversation; + adds a task due on the day shown.
 */
export function PlanAgenda({ tasks, conversations, onOpenTask, onOpenConversation, onAdd }: {
  tasks: readonly KanbanTask[];
  conversations: readonly ConversationItem[];
  onOpenTask: (taskId: string) => void;
  onOpenConversation: (backendId: string, conversationId: string) => void;
  /** Adds a task due on that day (`YYYY-MM-DD`). */
  onAdd: (dueDate: string) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const [due, scheduled, conversationColor] = useThemeColors(['warning', 'primary', 'success']);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);
  // Scheduled conversations show their titles (decrypted only once shown).
  useEffect(() => {
    for (const item of conversations) if (item.manifest.schedule) conversationList.wantTitles(item.backendId, [item.id]);
  }, [conversations]);
  const start = weekStart(now);
  const startTime = start.getTime();
  const items = useMemo(() => planAgenda(tasks, conversations.flatMap((item) => {
    const schedule = parseConversationSchedule(item.manifest.schedule);
    return schedule ? [{ backendId: item.backendId, conversationId: item.id, title: item.title || t('chat.untitledConversation'), at: schedule.at }] : [];
  }), now), [tasks, conversations, now, t]);
  const dates = useMemo(() => Array.from({ length: 7 }, (_, index) => {
    const date = new Date(startTime);
    date.setDate(date.getDate() + index);
    return date;
  }), [startTime]);
  const today = Math.min(6, Math.max(0, Math.round((new Date(now).setHours(0, 0, 0, 0) - startTime) / 86_400_000)));
  const days: AgendaDay[] = dates.map((date, index) => ({
    weekday: date.toLocaleDateString(locale, { weekday: 'short' }),
    date: date.getDate(),
    title: index === today ? t('kanban.calendarToday') : date.toLocaleDateString(locale, { weekday: 'long', month: 'short', day: 'numeric' }),
  }));
  const events: AgendaEvent[] = items.map((item: AgendaItem) => ({
    id: item.id,
    day: item.day,
    title: item.title,
    start: item.minutes === null ? t('kanban.agendaAllDay') : clock(item.minutes),
    end: '',
    startMinutes: item.minutes ?? 0,
    endMinutes: item.minutes === null ? 24 * 60 : item.minutes,
    color: item.type === 'due' ? due : item.type === 'taskSchedule' ? scheduled : conversationColor,
    badge: item.type === 'due' ? t('kanban.agendaDue') : t('kanban.agendaScheduled'),
  }));
  const date = new Date(now);
  const copy: AgendaScreenCopy = {
    title: t('sidebar.kanban'),
    month: date.toLocaleDateString(locale, { month: 'long' }),
    year: String(date.getFullYear()),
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
      days={days}
      events={events}
      today={today}
      now={date.getHours() * 60 + date.getMinutes()}
      nowLabel={clock(date.getHours() * 60 + date.getMinutes())}
      copy={copy}
      onEvent={(event) => {
        const item = items.find((entry) => entry.id === event.id);
        if (!item) return;
        if (item.source.kind === 'task') onOpenTask(item.source.taskId);
        else onOpenConversation(item.source.backendId, item.source.conversationId);
      }}
      onAdd={(day) => {
        const picked = dates[day] ?? dates[today];
        onAdd(`${picked.getFullYear()}-${String(picked.getMonth() + 1).padStart(2, '0')}-${String(picked.getDate()).padStart(2, '0')}`);
      }}
      bottomInset={insets.bottom}
    />
  );
}
