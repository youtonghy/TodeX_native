import { memo } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { isKanbanTaskOverdue, kanbanTaskConversationIds, type KanbanTask } from '../../session/kanbanTasks';
import { Icon } from '../icon';
import { ProgressRing } from '../progress-ring';
import { Tag } from '../tag';
import { Text } from '../ui/text';
import { PRIORITY_LABEL, PRIORITY_TONE, localDate, scheduleText, scheduleTone } from './kanban-data';
import { TaskActionsMenu } from './task-actions';

/**
 * A board card, laid out like the desktop's: priority and workspace, the
 * title, then since/completed with the subtask progress, due date, linked
 * conversations and the schedule line. Memoized: it renders again only when
 * its task, subtasks or workspace name change.
 */
export const TaskCard = memo(function TaskCard({ backendId, task, subtasks, workspaceName, canShift, onOpen, onDelete }: {
  backendId: string;
  task: KanbanTask;
  subtasks: readonly KanbanTask[];
  workspaceName: string;
  canShift: boolean;
  onOpen: (task: KanbanTask) => void;
  onDelete: (task: KanbanTask) => void;
}) {
  const t = useT();
  const overdue = isKanbanTaskOverdue(task);
  const doneSubtasks = subtasks.filter((item) => item.status === 'done').length;
  const conversations = kanbanTaskConversationIds(task).length;
  const schedule = scheduleText(task.schedule);
  return (
    <Pressable
      onPress={() => onOpen(task)}
      accessibilityRole="button"
      accessibilityLabel={t('kanban.openTask', { title: task.title })}
      className="gap-2 rounded-xl border border-border-button-default/60 bg-background-primary-default p-3 shadow-card active:bg-background-primary-hover web:hover:bg-background-primary-hover"
    >
      <View className="min-h-6 flex-row items-center gap-1.5">
        {task.priority ? <Tag tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Tag> : null}
        {workspaceName ? (
          <View className="min-w-0 shrink flex-row items-center gap-1 rounded-md border border-border-button-default px-1.5 py-0.5">
            <Icon name="folder-outline" size={11} className="text-foreground-icon-secondary" />
            <Text variant="caption-1" weight="medium" tone="secondary" numberOfLines={1} className="shrink">{workspaceName}</Text>
          </View>
        ) : null}
        <View className="flex-1" />
        <TaskActionsMenu backendId={backendId} task={task} canShift={canShift} onDelete={onDelete} />
      </View>
      <Text variant="body" weight="medium" className={task.status === 'done' ? 'text-text-secondary line-through' : 'text-text-primary'}>{task.title}</Text>
      {task.description ? (
        <Text variant="body-2" tone="secondary" numberOfLines={2}>{task.description}</Text>
      ) : null}
      <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
        <Text variant="caption-1" weight="medium" tone="secondary" className="mr-auto">
          {task.status === 'done' ? t('kanban.completedOn', { date: localDate(task.updatedAt) }) : t('kanban.since', { date: localDate(task.createdAt) })}
        </Text>
        {subtasks.length ? (
          <View className="flex-row items-center gap-1" accessibilityLabel={t('kanban.subtaskProgress', { done: doneSubtasks, total: subtasks.length })}>
            <ProgressRing value={doneSubtasks / subtasks.length} size={14} strokeWidth={2.5} />
            <Text variant="caption-1" weight="medium" tone="secondary" className="tabular-nums">{doneSubtasks}/{subtasks.length}</Text>
          </View>
        ) : null}
        {task.dueDate ? (
          <View className="flex-row items-center gap-1">
            <Icon name="calendar-outline" size={13} className={overdue ? 'text-text-error-primary' : 'text-foreground-icon-tertiary'} />
            <Text variant="caption-1" weight="medium" className={overdue ? 'text-text-error-primary' : 'text-text-secondary'}>{task.dueDate}{overdue ? t('kanban.overdue') : ''}</Text>
          </View>
        ) : null}
        {conversations ? (
          <View className="flex-row items-center gap-1" accessibilityLabel={t('kanban.conversationCount', { count: conversations })}>
            <Icon name="chatbubble-outline" size={13} className="text-foreground-icon-tertiary" />
            <Text variant="caption-1" weight="medium" tone="secondary" className="tabular-nums">{conversations}</Text>
          </View>
        ) : null}
      </View>
      {task.schedule && schedule ? (
        <View className="flex-row items-center gap-1">
          <Icon name="timer-outline" size={14} className={scheduleTone(task.schedule)} />
          <Text variant="caption-1" numberOfLines={1} className={`shrink ${scheduleTone(task.schedule)}`}>{schedule}</Text>
        </View>
      ) : null}
    </Pressable>
  );
});
