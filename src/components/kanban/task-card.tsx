import { memo } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { isKanbanTaskOverdue, kanbanTaskConversationIds, type KanbanTask } from '../../session/kanbanTasks';
import { formatTaskDates, shortDay } from '../../session/planCalendar';
import { Icon } from '../icon';
import { ProgressRing } from '../progress-ring';
import { Tag } from '../tag';
import { PRIORITY_LABEL, PRIORITY_TONE, localDate, scheduleText, scheduleTone } from './kanban-data';
import { TaskActionsMenu } from './task-actions';
import { Text } from '../text';

/**
 * A board card, laid out like the desktop's: priority and workspace, the
 * title, then since/completed with the subtask progress, date range, linked
 * conversations and the schedule line. Memoized: it renders again only when
 * its task, subtasks or workspace name change.
 */
export const TaskCard = memo(function TaskCard({ backendId, task, subtasks, workspaceName, canShift, onOpen, onDelete }: {
  backendId: string;
  task: KanbanTask;
  subtasks: readonly KanbanTask[];
  workspaceName: string;
  canShift: boolean;
  onOpen: (backendId: string, task: KanbanTask) => void;
  onDelete: (backendId: string, task: KanbanTask) => void;
}) {
  const t = useT();
  const overdue = isKanbanTaskOverdue(task);
  const doneSubtasks = subtasks.filter((item) => item.status === 'done').length;
  const conversations = kanbanTaskConversationIds(task).length;
  const schedule = scheduleText(task.schedule);
  return (
    <Pressable
      onPress={() => onOpen(backendId, task)}
      accessibilityRole="button"
      accessibilityLabel={t('kanban.openTask', { title: task.title })}
      className="gap-2 rounded-xl border border-border bg-surface p-3 active:bg-surface web:hover:bg-surface/60"
    >
      <View className="min-h-6 flex-row items-center gap-1.5">
        {task.priority ? <Tag tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Tag> : null}
        <View className="min-w-0 flex-1 flex-row items-center gap-1">
          <Icon name="folder-outline" size={13} className="text-muted" />
          <Text size="xs" numberOfLines={1} className="shrink text-muted">{workspaceName}</Text>
        </View>
        <TaskActionsMenu backendId={backendId} task={task} canShift={canShift} onDelete={(item) => onDelete(backendId, item)} />
      </View>
      <Text size="sm" className={`font-medium ${task.status === 'done' ? 'text-muted' : 'text-foreground'}`}>{task.title}</Text>
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
        <Text size="xs" className="mr-auto text-muted">
          {task.status === 'done' ? t('kanban.completedOn', { date: localDate(task.updatedAt) }) : t('kanban.since', { date: localDate(task.createdAt) })}
        </Text>
        {subtasks.length ? (
          <View className="flex-row items-center gap-1" accessibilityLabel={t('kanban.subtaskProgress', { done: doneSubtasks, total: subtasks.length })}>
            <ProgressRing value={doneSubtasks / subtasks.length} size={14} strokeWidth={2.5} />
            <Text size="xs" className="tabular-nums text-muted">{doneSubtasks}/{subtasks.length}</Text>
          </View>
        ) : null}
        {task.dueDate ? (
          <View className="flex-row items-center gap-1" accessibilityLabel={`${t('kanban.dateRange')}: ${formatTaskDates(task)}`}>
            <Icon name="calendar-outline" size={13} className={overdue ? 'text-destructive' : 'text-muted'} />
            <Text size="xs" className={overdue ? 'text-destructive' : 'text-muted'}>{task.startDate ? formatTaskDates(task, shortDay) : task.dueDate}{overdue ? t('kanban.overdue') : ''}</Text>
          </View>
        ) : null}
        {conversations ? (
          <View className="flex-row items-center gap-1" accessibilityLabel={t('kanban.conversationCount', { count: conversations })}>
            <Icon name="chatbubble-outline" size={13} className="text-muted" />
            <Text size="xs" className="tabular-nums text-muted">{conversations}</Text>
          </View>
        ) : null}
      </View>
      {task.schedule && schedule ? (
        <View className="flex-row items-center gap-1">
          <Icon name="timer-outline" size={14} className={scheduleTone(task.schedule)} />
          <Text size="xs" numberOfLines={1} className={`shrink ${scheduleTone(task.schedule)}`}>{schedule}</Text>
        </View>
      ) : null}
    </Pressable>
  );
});
