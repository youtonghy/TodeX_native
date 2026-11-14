import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ProviderIcon } from '../../components/conversations/sidebar-icons';
import { Icon } from '../../components/icon';
import { ChoiceChips } from '../../components/kanban/choice-chips';
import { PRIORITY_LABEL, PRIORITY_TONE, STATUS_LABEL, keptConversationIds, linkedConversations, localDate, scheduleText, scheduleTone } from '../../components/kanban/kanban-data';
import { DeleteTaskDialog, TaskActionsMenu, useOpenTaskConversation, useStartTaskConversation } from '../../components/kanban/task-actions';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Tag } from '../../components/tag';
import { Button, ButtonText } from '../../components/ui/button';
import { Heading } from '../../components/ui/heading';
import { Input, InputField } from '../../components/ui/input';
import { Text } from '../../components/ui/text';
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
import { useBackendConversations } from '../../session/useConversations';
import { useKanbanTasks } from '../../session/useKanban';

function Section({ title, status, children }: { title: string; status?: string; children: ReactNode }) {
  return (
    <View className="gap-2">
      <View className="flex-row items-baseline gap-2 px-1">
        <Text variant="body-2" weight="medium" tone="secondary">{title}</Text>
        {status ? <Text variant="caption-1" tone="tertiary">{status}</Text> : null}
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
                key={subtask.id}
                prefix={(
                  <Pressable
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: done }}
                    accessibilityLabel={subtask.title}
                    hitSlop={8}
                    onPress={() => kanbanTasks.setStatus(backendId, subtask.id, done ? 'planned' : 'done')}
                  >
                    <Icon name={done ? 'checkmark-circle' : 'ellipse-outline'} size={22} className={done ? 'text-success' : 'text-foreground-icon-secondary'} />
                  </Pressable>
                )}
                title={subtask.title}
                titleClassName={done ? 'text-text-tertiary line-through' : undefined}
                description={t(STATUS_LABEL[subtask.status])}
                onPress={() => router.push({ pathname: '/kanban/task', params: { backendId, taskId: subtask.id } })}
                accessibilityLabel={t('kanban.openTask', { title: subtask.title })}
                suffix={<Icon name="chevron-forward" size={16} className="text-foreground-icon-secondary" />}
              />
            );
          })}
        </ListGroup>
      ) : null}
      <View className="flex-row items-center gap-2">
        <Input className="flex-1">
          <InputField
            value={draft}
            onChangeText={setDraft}
            placeholder={t('kanban.addSubtask')}
            accessibilityLabel={t('kanban.addSubtask')}
            maxLength={KANBAN_TASK_TITLE_LIMIT}
            returnKeyType="done"
            onSubmitEditing={add}
          />
        </Input>
        <Button size="sm" variant="secondary" isDisabled={!draft.trim()} onPress={add}><ButtonText>{t('kanban.add')}</ButtonText></Button>
      </View>
    </Section>
  );
}

/** The linked conversations: open, unlink, clear stale links, start the task's conversation, or link another of the workspace. */
function Conversations({ backendId, task, all }: { backendId: string; task: KanbanTask; all: readonly KanbanTask[] }) {
  const t = useT();
  const [muted] = useThemeColors(['text-secondary']);
  const data = useBackendConversations(backendId);
  const openConversation = useOpenTaskConversation(backendId);
  const startConversation = useStartTaskConversation(backendId);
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
              key={item.id}
              prefix={<ProviderIcon provider={item.provider} color={muted} size={18} />}
              title={conversationTitle(item, t)}
              onPress={() => openConversation(item.id)}
              accessibilityLabel={`${t('kanban.openConversation')}: ${conversationTitle(item, t)}`}
              suffix={(
                <Button size="sm" variant="ghost" accessibilityLabel={t('kanban.detachAria')} onPress={() => kanbanTasks.detachConversation(backendId, task.id, item.id)}>
                  <ButtonText>{t('kanban.detach')}</ButtonText>
                </Button>
              )}
            />
          ))}
        </ListGroup>
      ) : (
        <Text variant="body-2" tone="secondary">{hasSubtasks ? t('kanban.conversationsInSubtasks') : t('kanban.noConversations')}</Text>
      )}
      {stale ? (
        <View className="flex-row items-center gap-2">
          <Icon name="unlink-outline" size={16} className="text-foreground-icon-secondary" />
          <Text variant="body-2" tone="secondary" className="flex-1">{t('kanban.linkStale')} ({stale})</Text>
          <Button size="sm" variant="ghost" onPress={() => kanbanTasks.setConversations(backendId, task.id, keptConversationIds(task, data))}>
            <ButtonText>{t('kanban.clearStale')}</ButtonText>
          </Button>
        </View>
      ) : null}
      <View className="flex-row flex-wrap gap-2">
        {canStart ? (
          <Button onPress={() => startConversation(task)}>
            <Icon name="chatbubble-outline" size={16} className="text-white" />
            <ButtonText>{t('kanban.startConversation')}</ButtonText>
          </Button>
        ) : null}
        <Button variant={linking ? 'secondary' : 'outline'} accessibilityState={{ expanded: linking }} onPress={() => setLinking((value) => !value)}>
          <Icon name="link-outline" size={16} className="text-foreground-icon-primary" />
          <ButtonText>{t('kanban.attach')}</ButtonText>
        </Button>
      </View>
      {linking ? (
        linkable.length ? (
          <ListGroup>
            {linkable.map((item) => (
              <ListGroupItem
                key={item.id}
                prefix={<ProviderIcon provider={item.provider} color={muted} size={18} />}
                title={conversationTitle(item, t)}
                onPress={() => {
                  kanbanTasks.attachConversation(backendId, task.id, item.id);
                  setLinking(false);
                }}
                suffix={<Icon name="add" size={18} className="text-foreground-icon-secondary" />}
              />
            ))}
          </ListGroup>
        ) : (
          <Text variant="body-2" tone="secondary">{t('kanban.noLinkable')}</Text>
        )
      ) : null}
    </Section>
  );
}

/** A task's details (the desktop's ticket sheet): properties, schedule, subtasks and conversations. */
export default function TaskScreen() {
  const t = useT();
  const { backendId, taskId } = useLocalSearchParams<{ backendId: string; taskId: string }>();
  const all = useKanbanTasks(backendId);
  const data = useBackendConversations(backendId);
  const [deleting, setDeleting] = useState<KanbanTask | null>(null);
  const [leaving, setLeaving] = useState(false);
  const task = all.find((item) => item.id === taskId && !item.deletedAt);
  const subtasks = useMemo(() => kanbanSubtasks(all, taskId), [all, taskId]);
  // Deleted here or on another device: back to the board.
  if (!task) return leaving ? null : <Redirect href="/kanban" />;
  const parent = task.parentId ? all.find((item) => item.id === task.parentId && !item.deletedAt) : undefined;
  const workspace = data.workspaces.find((item) => item.id === task.workspaceId);
  const overdue = isKanbanTaskOverdue(task);
  const schedule = scheduleText(task.schedule);

  return (
    <>
      <Stack.Screen
        options={{
          title: t('kanban.taskDetails'),
          headerRight: () => <TaskActionsMenu backendId={backendId} task={task} canShift onDelete={setDeleting} />,
        }}
      />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-6 p-4 pb-12" keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <View className="gap-2">
          <View className="flex-row flex-wrap items-center gap-1.5">
            {task.priority ? <Tag tone={PRIORITY_TONE[task.priority]}>{t(PRIORITY_LABEL[task.priority])}</Tag> : null}
            <View className="flex-row items-center gap-1 rounded-md border border-border-button-default px-1.5 py-0.5">
              <Icon name="folder-outline" size={12} className="text-foreground-icon-secondary" />
              <Text variant="caption-1" weight="medium" tone="secondary" numberOfLines={1} className="shrink">{workspace?.name ?? t('kanban.workspace')}</Text>
            </View>
          </View>
          {parent ? (
            <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/kanban/task', params: { backendId, taskId: parent.id } })} className="flex-row items-center gap-1">
              <Icon name="return-up-back-outline" size={14} className="text-foreground-icon-secondary" />
              <Text variant="body-2" tone="secondary" numberOfLines={1} className="shrink">{parent.title}</Text>
            </Pressable>
          ) : null}
          <Heading size="lg" className="text-text-primary">{task.title}</Heading>
          <Text variant="caption-1" tone="secondary">{t('kanban.createdAt', { date: localDate(task.createdAt) })}</Text>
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
          <View className="rounded-2xl bg-background-secondary-default p-3.5">
            <Text variant="body-2" tone={task.description ? 'primary' : 'secondary'} selectable>
              {task.description || t('kanban.noDescription')}
            </Text>
          </View>
        </Section>

        <Section title={t('kanban.dueDate')}>
          <View className="flex-row items-center gap-1.5 px-1">
            <Icon name="calendar-outline" size={16} className={overdue ? 'text-text-error-primary' : 'text-foreground-icon-secondary'} />
            <Text variant="body-2" tone={overdue ? 'danger' : task.dueDate ? 'primary' : 'secondary'}>
              {task.dueDate ? `${task.dueDate}${overdue ? t('kanban.overdue') : ''}` : t('kanban.noDueDate')}
            </Text>
          </View>
        </Section>

        {task.schedule && schedule ? (
          <View className="flex-row items-center gap-2">
            <Icon name="timer-outline" size={16} className={scheduleTone(task.schedule)} />
            <Text variant="body-2" className={`flex-1 ${scheduleTone(task.schedule)}`}>{schedule}</Text>
            {task.schedule.status === 'pending' ? (
              <Button size="sm" variant="outline" onPress={() => kanbanTasks.cancelSchedule(backendId, task.id)}>
                <ButtonText>{t('kanban.scheduleCancel')}</ButtonText>
              </Button>
            ) : null}
          </View>
        ) : null}

        {!parent ? <Subtasks backendId={backendId} task={task} subtasks={subtasks} /> : null}
        <Conversations backendId={backendId} task={task} all={all} />
      </ScrollView>
      <DeleteTaskDialog backendId={backendId} task={deleting} onClose={() => setDeleting(null)} onDeleted={() => {
        setLeaving(true);
        router.back();
      }} />
    </>
  );
}
