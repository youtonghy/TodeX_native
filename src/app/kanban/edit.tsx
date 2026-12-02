import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { View, type TextInputInstance } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Field } from '../../components/field';
import { ChoiceChips } from '../../components/kanban/choice-chips';
import { PRIORITY_LABEL, STATUS_LABEL, boardWorkspaces, validDueDate } from '../../components/kanban/kanban-data';
import { Notice } from '../../components/notice';
import { useT } from '../../i18n';
import { kanbanTasks } from '../../session';
import {
  KANBAN_TASK_DESCRIPTION_LIMIT,
  KANBAN_TASK_LIMIT,
  KANBAN_TASK_TITLE_LIMIT,
  kanbanTaskPriorities,
  kanbanTaskStatuses,
  type KanbanTask,
  type KanbanTaskPriority,
  type KanbanTaskStatus,
} from '../../session/kanbanTasks';
import { useBackendConversations } from '../../session/useConversations';
import { Button } from '@todex/beui/beui/components/button';
import { Input } from '@todex/beui/beui/components/input';
import { TextArea } from '../../components/text-area';
import { Switch } from '@todex/beui/beui/components/switch';
import { Text } from '../../components/text';

const NO_PRIORITY = 'none';
type PriorityChoice = KanbanTaskPriority | typeof NO_PRIORITY;

const isStatus = (value: string | undefined): value is KanbanTaskStatus => kanbanTaskStatuses.some((status) => status === value);

/** The task form: title, description (a subtask's prompt), due date, priority, workspace, and on creation the status. */
function TaskForm({ backendId, task, initialWorkspaceId, initialStatus, initialDueDate }: {
  backendId: string;
  /** The task edited; a new one is created without. */
  task: KanbanTask | null;
  initialWorkspaceId: string;
  initialStatus: KanbanTaskStatus;
  /** A new task's due date (the plan's agenda adds one on the day picked). */
  initialDueDate: string;
}) {
  const t = useT();
  const data = useBackendConversations(backendId);
  const workspaces = boardWorkspaces(data);
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? initialDueDate);
  const [priority, setPriority] = useState<PriorityChoice>(task?.priority ?? NO_PRIORITY);
  const [status, setStatus] = useState<KanbanTaskStatus>(initialStatus);
  const [pickedWorkspace, setWorkspaceId] = useState(task?.workspaceId ?? initialWorkspaceId);
  // The list may load after the form opened: fall back to its first workspace.
  const workspaceId = task?.parentId || workspaces.some((workspace) => workspace.id === pickedWorkspace) ? pickedWorkspace : workspaces[0]?.id ?? '';
  const [error, setError] = useState('');
  // The desktop create form's "Keep creating": the form stays for the next task.
  const [keepCreating, setKeepCreating] = useState(false);
  const titleRef = useRef<TextInputInstance>(null);
  const subtask = Boolean(task?.parentId);
  const dueValid = validDueDate(dueDate.trim());

  const save = () => {
    const due = dueDate.trim();
    const chosenPriority = priority === NO_PRIORITY ? null : priority;
    if (!title.trim() || !dueValid || !workspaceId) return;
    if (task) {
      kanbanTasks.rename(backendId, task.id, title);
      kanbanTasks.updateDetails(backendId, task.id, { description, dueDate: due });
      kanbanTasks.setPriority(backendId, task.id, chosenPriority);
      // A subtask stays with its parent; a task moves with its subtasks, to the end of its status group.
      if (!subtask && workspaceId !== task.workspaceId) {
        kanbanTasks.move(backendId, [task.id], { workspaceId, status: task.status, index: Number.MAX_SAFE_INTEGER });
      }
    } else {
      const created = kanbanTasks.add(backendId, workspaceId, title, { description, dueDate: due, ...(chosenPriority ? { priority: chosenPriority } : {}) });
      if (!created) {
        setError(t('kanban.taskLimit', { limit: KANBAN_TASK_LIMIT }));
        return;
      }
      if (status !== 'planned') kanbanTasks.setStatus(backendId, created.id, status);
      if (keepCreating) {
        setTitle('');
        setDescription('');
        setDueDate(initialDueDate);
        setError('');
        titleRef.current?.focus();
        return;
      }
    }
    router.back();
  };

  const descriptionLabel = subtask ? t('kanban.promptLabel') : t('kanban.descLabel');
  return (
    <>
      <Stack.Screen
        options={{
          title: task ? t('kanban.edit') : t('kanban.newTask'),
          headerRight: () => (
            <Button className="self-center" size="sm" variant="ghost" disabled={!title.trim() || !dueValid || !workspaceId} onPress={save}>{task ? t('common.save') : t('kanban.add')}</Button>
          ),
        }}
      />
      {/* Not `automaticallyAdjustKeyboardInsets`: with the transparent header
          it scrolled the focused title under the header (iPhone 13 mini). */}
      <KeyboardAwareScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background"
        contentContainerClassName="gap-5 p-4 pb-10"
        keyboardShouldPersistTaps="handled"
        bottomOffset={16}
      >
        {error ? <Notice status="danger" description={error} /> : null}
        <Field label={t('kanban.titlePlaceholder')} isRequired>
          <Input ref={titleRef} value={title} onChangeText={setTitle} placeholder={t('kanban.titlePlaceholder')} maxLength={KANBAN_TASK_TITLE_LIMIT} autoFocus={!task} returnKeyType="done" />
        </Field>
        <Field label={descriptionLabel}>
          <TextArea value={description} onChangeText={setDescription} placeholder={subtask ? t('kanban.promptPlaceholder') : t('kanban.descPlaceholder')} accessibilityLabel={descriptionLabel} maxLength={KANBAN_TASK_DESCRIPTION_LIMIT} />
        </Field>
        <Field label={t('kanban.dueDateAria')} error={dueValid ? '' : t('kanban.dueDateInvalid')}>
          <Input value={dueDate} onChangeText={setDueDate} placeholder={t('kanban.dueDatePlaceholder')} accessibilityLabel={t('kanban.dueDate')} keyboardType="numbers-and-punctuation" autoCapitalize="none" autoCorrect={false} maxLength={10} />
        </Field>
        <Field label={t('kanban.priority')}>
          <ChoiceChips
            label={t('kanban.priority')}
            value={priority}
            onChange={setPriority}
            options={[{ id: NO_PRIORITY, label: t('kanban.priorityNone') }, ...kanbanTaskPriorities.map((id) => ({ id, label: t(PRIORITY_LABEL[id]) }))]}
          />
        </Field>
        {!task ? (
          <Field label={t('kanban.setStatus')}>
            <ChoiceChips label={t('kanban.setStatus')} value={status} onChange={setStatus} options={kanbanTaskStatuses.map((id) => ({ id, label: t(STATUS_LABEL[id]) }))} />
          </Field>
        ) : null}
        {!subtask ? (
          <Field label={t('kanban.workspace')} isRequired>
            {workspaces.length ? (
              <ChoiceChips label={t('kanban.workspace')} value={workspaceId} onChange={setWorkspaceId} options={workspaces.map((workspace) => ({ id: workspace.id, label: workspace.name }))} />
            ) : (
              <Notice description={t('kanban.noWorkspacesHint')} />
            )}
          </Field>
        ) : null}
        {!task ? (
          <View className="flex-row items-center justify-between gap-3">
            <Text size="sm" className="text-muted">{t('kanban.keepCreating')}</Text>
            <Switch accessibilityLabel={t('kanban.keepCreating')} checked={keepCreating} onCheckedChange={() => setKeepCreating(!keepCreating)} />
          </View>
        ) : null}
      </KeyboardAwareScrollView>
    </>
  );
}

/** Creates a task (`workspaceId`, `status` and `dueDate` preset it) or edits one (`taskId`). */
export default function TaskFormScreen() {
  const params = useLocalSearchParams<{ backendId: string; taskId?: string; workspaceId?: string; status?: string; dueDate?: string }>();
  // The form starts from the task as it was when the screen opened.
  const [task] = useState(() => (params.taskId ? kanbanTasks.tasks(params.backendId).find((item) => item.id === params.taskId && !item.deletedAt) ?? null : null));
  if (params.taskId && !task) return <Redirect href="/kanban" />;
  return (
    <TaskForm
      backendId={params.backendId}
      task={task}
      initialWorkspaceId={params.workspaceId ?? ''}
      initialStatus={isStatus(params.status) ? params.status : 'planned'}
      initialDueDate={params.dueDate ?? ''}
    />
  );
}
