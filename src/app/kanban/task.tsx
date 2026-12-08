import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { ProviderIcon } from '../../components/conversations/sidebar-icons';
import { Icon, iconSource } from '../../components/icon';
import { ChoiceChips } from '../../components/kanban/choice-chips';
import { PRIORITY_LABEL, PRIORITY_TONE, STATUS_LABEL, keptConversationIds, linkedConversations, localDate, scheduleText, scheduleTone } from '../../components/kanban/kanban-data';
import { DeleteTaskDialog, TaskActionsMenu, useCanScheduleTask, useDraftToTaskConversation, useOpenTaskConversation, useScheduleTaskConversation, useStartTaskConversation } from '../../components/kanban/task-actions';
import { TaskActivity } from '../../components/kanban/task-activity';
import { MenuButton } from '../../components/menu-button';
import { Menu, MenuContent, MenuItem, MenuSeparator } from '@todex/beui/beui/components/menu';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Tag } from '../../components/tag';
import { useThemeColors } from '../../components/use-theme-colors';
import { useT } from '../../i18n';
import { kanbanTasks } from '../../session';
import { listedConversation, type ConversationItem } from '../../session/conversations';
import {
  KANBAN_TASK_TITLE_LIMIT,
  isKanbanTaskOverdue,
  kanbanSubtasks,
  kanbanTaskCanStartConversation,
  kanbanTaskConversationIds,
  kanbanTaskStatuses,
  type KanbanTask,
} from '../../session/kanbanTasks';
import { useBackendConversations, useWantTitles } from '../../session/useConversations';
import { useKanbanTasks, useWatchKanban } from '../../session/useKanban';
import { formatTaskDates, planningRanges, rangeDayCount } from '../../session/planCalendar';
import { Button } from '@todex/beui/beui/components/button';
import { Heading, Text } from '../../components/text';
import { Input } from '@todex/beui/beui/components/input';

function Section({ title, status, children }: { title: string; status?: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <View className="flex-row items-baseline gap-2">
        <Text size="sm" className="font-semibold text-foreground">{title}</Text>
        {status ? <Text size="xs" className="text-muted">{status}</Text> : null}
      </View>
      {children}
    </View>
  );
}

function conversationTitle(item: ConversationItem, t: ReturnType<typeof useT>): string {
  return item.title === null ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation');
}

/** The subtasks: done toggles, the rows open each subtask, and a field adds one. */
function Subtasks({ backendId, task, subtasks }: { backendId: string; task: KanbanTask; subtasks: KanbanTask[] }) {
  const t = useT();
  const [draft, setDraft] = useState('');
  const remaining = subtasks.filter((item) => item.status !== 'done').length;
  const add = () => {
    if (kanbanTasks.add(backendId, task.workspaceId, draft, { parentId: task.id })) setDraft('');
  };
  return (
    <Section
      title={t('kanban.subtasks')}
      status={!subtasks.length ? t('kanban.subtasksEmpty') : remaining ? t('kanban.subtasksLeft', { count: remaining }) : t('kanban.subtasksDone')}
    >
      {subtasks.length ? (
        <ListGroup>
          {subtasks.map((subtask) => {
            const done = subtask.status === 'done';
            return (
              <ListGroupItem
                truncate
                key={subtask.id}
                prefix={(
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: done }}
                    accessibilityLabel={subtask.title}
                    hitSlop={8}
                    onPress={() => kanbanTasks.setStatus(backendId, subtask.id, done ? 'planned' : 'done')}
                  >
                    <Icon name={done ? 'checkmark-circle' : 'ellipse-outline'} size={22} className={done ? 'text-success' : 'text-muted'} />
                  </Pressable>
                )}
                title={subtask.title}
                titleClassName={done ? 'text-muted line-through' : undefined}
                description={t(STATUS_LABEL[subtask.status])}
                onPress={() => router.push({ pathname: '/kanban/task', params: { backendId, taskId: subtask.id } })}
                accessibilityLabel={t('kanban.openTask', { title: subtask.title })}
                suffix={<Icon name="chevron-forward" size={16} className="text-muted" />}
              />
            );
          })}
        </ListGroup>
      ) : null}
      <View className="flex-row items-center gap-2">
        <Input className="flex-1" value={draft} onChangeText={setDraft} placeholder={t('kanban.addSubtask')} accessibilityLabel={t('kanban.addSubtask')} maxLength={KANBAN_TASK_TITLE_LIMIT} returnKeyType="done" onSubmitEditing={add} />
        <Button size="sm" variant="secondary" disabled={!draft.trim()} onPress={add}>{t('kanban.add')}</Button>
      </View>
    </Section>
  );
}

/** The linked conversations: open, unlink, clear stale links, start the task's conversation, or link another of the workspace. */
function Conversations({ backendId, task, all }: { backendId: string; task: KanbanTask; all: readonly KanbanTask[] }) {
  const t = useT();
  const [muted] = useThemeColors(['muted']);
  const data = useBackendConversations(backendId);
  // Linked conversations and the link picker show titles.
  useWantTitles(backendId);
  const openConversation = useOpenTaskConversation(backendId);
  const startConversation = useStartTaskConversation(backendId);
  const scheduleConversation = useScheduleTaskConversation(backendId);
  const canSchedule = useCanScheduleTask(backendId, task);
  const draftToConversation = useDraftToTaskConversation(backendId);
  const [linking, setLinking] = useState(false);
  const { linked, stale } = linkedConversations(task, data);
  const hasSubtasks = all.some((item) => item.parentId === task.id && !item.deletedAt);
  const canStart = kanbanTaskCanStartConversation(task, all);
  // Private conversations never link to tasks (as on the desktop).
  const linkable = useMemo(() => {
    const ids = new Set(kanbanTaskConversationIds(task));
    return data.conversations
      .filter((item) => item.workspaceId === task.workspaceId && listedConversation(item) && !item.ephemeral && !ids.has(item.id))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [data.conversations, task]);

  return (
    <Section title={t('kanban.conversations')}>
      {linked.length ? (
        <ListGroup>
          {linked.map((item) => (
            <ListGroupItem
              truncate
              key={item.id}
              prefix={<ProviderIcon provider={item.provider} color={muted} size={18} />}
              title={conversationTitle(item, t)}
              onPress={() => openConversation(item.id)}
              accessibilityLabel={`${t('kanban.openConversation')}: ${conversationTitle(item, t)}`}
              suffix={(
                <View className="flex-row items-center">
                  <Button size="icon" variant="ghost" accessibilityLabel={`${t('kanban.draftToChat')}: ${conversationTitle(item, t)}`} onPress={() => draftToConversation(task, item.id)} icon={iconSource('create-outline')} />
                  <Button size="sm" variant="ghost" accessibilityLabel={t('kanban.detachAria')} onPress={() => kanbanTasks.detachConversation(backendId, task.id, item.id)}>{t('kanban.detach')}</Button>
                </View>
              )}
            />
          ))}
        </ListGroup>
      ) : (
        <Text size="sm" className="text-muted">{hasSubtasks ? t('kanban.conversationsInSubtasks') : t('kanban.noConversations')}</Text>
      )}
      {stale ? (
        <View className="flex-row items-center gap-2">
          <Icon name="unlink-outline" size={16} className="text-muted" />
          <Text size="sm" className="flex-1 text-muted">{t('kanban.linkStale')} ({stale})</Text>
          <Button size="sm" variant="ghost" onPress={() => kanbanTasks.setConversations(backendId, task.id, keptConversationIds(task, data))}>{t('kanban.clearStale')}</Button>
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {canStart ? (
          <Button onPress={() => startConversation(task)} startIcon={iconSource('chatbubble-outline')}>{t('kanban.startConversation')}</Button>
        ) : null}
        {canSchedule ? (
          <Button variant="secondary" onPress={() => scheduleConversation(task)} startIcon={iconSource('timer-outline')}>{t('kanban.schedule')}</Button>
        ) : null}
        <Button variant={linking ? 'secondary' : 'outline'} accessibilityState={{ expanded: linking }} onPress={() => setLinking((value) => !value)} startIcon={iconSource('link-outline')}>{t('kanban.attach')}</Button>
      </View>
      {linking ? (
        linkable.length ? (
          <ListGroup>
            {linkable.map((item) => (
              <ListGroupItem
                truncate
                key={item.id}
                prefix={<ProviderIcon provider={item.provider} color={muted} size={18} />}
                title={conversationTitle(item, t)}
                onPress={() => {
                  kanbanTasks.attachConversation(backendId, task.id, item.id);
                  setLinking(false);
                }}
                suffix={<Icon name="add" size={18} className="text-muted" />}
              />
            ))}
          </ListGroup>
        ) : (
          <Text size="sm" className="text-muted">{t('kanban.noLinkable')}</Text>
        )
      ) : null}
    </Section>
  );
}

/**
 * The task's date range (the desktop ticket sheet's `DateRangeProperty`): the
 * range, a menu of the desktop's quick ranges, and clear. Typed dates are
 * edited in the task form.
 */
function DateRange({ backendId, task }: { backendId: string; task: KanbanTask }) {
  const t = useT();
  const overdue = isKanbanTaskOverdue(task);
  const days = rangeDayCount(task);
  return (
    <Section title={t('kanban.dateRange')} status={task.startDate ? t('kanban.rangeDays', { count: days }) : undefined}>
      <View className="flex-row items-center gap-1.5">
        <Icon name="calendar-outline" size={16} className={overdue ? 'text-destructive' : 'text-muted'} />
        <Text size="sm" className={`flex-1 ${overdue ? 'text-destructive' : task.dueDate ? 'text-foreground' : 'text-muted'}`}>
          {task.dueDate ? `${formatTaskDates(task)}${overdue ? t('kanban.overdue') : ''}` : t('kanban.noDateRange')}
        </Text>
        <Menu>
          <MenuButton size="sm" variant="outline" accessibilityLabel={t('kanban.dateRange')} startIcon={iconSource('calendar-outline')} endIcon={iconSource('chevron-down')}>{t('kanban.dateRange')}</MenuButton>
          <MenuContent align="end" width={224}>
            {planningRanges(new Date()).map((range) => (
              <MenuItem key={range.id} onSelect={() => kanbanTasks.updateDetails(backendId, task.id, { startDate: range.startDate, dueDate: range.dueDate })}>
                {t(range.label)}
              </MenuItem>
            ))}
            {task.dueDate ? <MenuSeparator /> : null}
            {task.dueDate ? (
              <MenuItem icon={iconSource('close')} onSelect={() => kanbanTasks.updateDetails(backendId, task.id, { startDate: '', dueDate: '' })}>{t('kanban.clearDateRange')}</MenuItem>
            ) : null}
          </MenuContent>
        </Menu>
      </View>
    </Section>
  );
}

/** A task's details (the desktop's ticket sheet): properties, schedule, subtasks and conversations. */
export default function TaskScreen() {
  useWatchKanban();
  const t = useT();
  const { backendId, taskId } = useLocalSearchParams<{ backendId: string; taskId: string }>();
  const all = useKanbanTasks(backendId);
  const data = useBackendConversations(backendId);
  const [deleting, setDeleting] = useState<KanbanTask | null>(null);
  const [leaving, setLeaving] = useState(false);
  const task = all.find((item) => item.id === taskId && !item.deletedAt);
  const subtasks = useMemo(() => kanbanSubtasks(all, taskId), [all, taskId]);
  const current = all.find((item) => item.id === taskId && !item.deletedAt);
  // Activity across the task's own conversations and its subtasks' (the desktop's `activityIds`).
  const activityIds = useMemo(
    () => (current ? [current, ...subtasks].flatMap((item) => kanbanTaskConversationIds(item)) : []),
    [current, subtasks],
  );
  // Deleted here or on another device: back to the board.
  if (!task) return leaving ? null : <Redirect href="/kanban" />;
  const parent = task.parentId ? all.find((item) => item.id === task.parentId && !item.deletedAt) : undefined;
  const workspace = data.workspaces.find((item) => item.id === task.workspaceId);
  const schedule = scheduleText(task.schedule);

  return (
    <>
      <Stack.Screen
        options={{
          title: t('kanban.taskDetails'),
          headerRight: () => <TaskActionsMenu backendId={backendId} task={task} canShift onDelete={setDeleting} />,
        }}
      />
      <KeyboardAwareScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4 pb-12" keyboardShouldPersistTaps="handled" bottomOffset={16}>
        <View className="gap-2">
          <View className="flex-row flex-wrap items-center gap-1.5">
            {task.priority ? <Tag tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Tag> : null}
            <Icon name="folder-outline" size={14} className="text-muted" />
            <Text size="sm" numberOfLines={1} className="shrink text-muted">{workspace?.name ?? t('kanban.workspace')}</Text>
          </View>
          {parent ? (
            <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/kanban/task', params: { backendId, taskId: parent.id } })} className="flex-row items-center gap-1">
              <Icon name="return-up-back-outline" size={14} className="text-muted" />
              <Text size="sm" numberOfLines={1} className="shrink text-muted">{parent.title}</Text>
            </Pressable>
          ) : null}
          <Heading size="lg" className="text-foreground">{task.title}</Heading>
          <Text size="xs" className="text-muted">{t('kanban.createdAt', { date: localDate(task.createdAt) })}</Text>
        </View>

        <Section title={t('kanban.setStatus')}>
          <ChoiceChips
            label={t('kanban.setStatus')}
            value={task.status}
            onChange={(status) => kanbanTasks.setStatus(backendId, task.id, status)}
            options={kanbanTaskStatuses.map((id) => ({ id, label: t(STATUS_LABEL[id]) }))}
          />
        </Section>

        <Section title={parent ? t('kanban.promptLabel') : t('kanban.descLabel')}>
          <Text size="sm" className={task.description ? 'text-foreground' : 'text-muted'} selectable>
            {task.description || t('kanban.noDescription')}
          </Text>
        </Section>

        <DateRange backendId={backendId} task={task} />

        {task.schedule && schedule ? (
          <View className="flex-row items-center gap-2">
            <Icon name="timer-outline" size={16} className={scheduleTone(task.schedule)} />
            <Text size="sm" className={`flex-1 ${scheduleTone(task.schedule)}`}>{schedule}</Text>
            {task.schedule.status === 'pending' ? (
              <Button size="sm" variant="outline" onPress={() => kanbanTasks.cancelSchedule(backendId, task.id)}>{t('kanban.scheduleCancel')}</Button>
            ) : null}
          </View>
        ) : null}

        {!parent ? <Subtasks backendId={backendId} task={task} subtasks={subtasks} /> : null}
        <Conversations backendId={backendId} task={task} all={all} />
        <TaskActivity backendId={backendId} conversationIds={activityIds} />
      </KeyboardAwareScrollView>
      <DeleteTaskDialog backendId={backendId} task={deleting} onClose={() => setDeleting(null)} onDeleted={() => {
        setLeaving(true);
        router.back();
      }} />
    </>
  );
}
