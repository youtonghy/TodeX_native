import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { Field } from '../../components/field';
import { ChoiceChips } from '../../components/kanban/choice-chips';
import { PRIORITY_LABEL, STATUS_LABEL, boardWorkspaces, validDueDate } from '../../components/kanban/kanban-data';
import { Notice } from '../../components/notice';
import { Button, ButtonText } from '../../components/ui/button';
import { Input, InputField } from '../../components/ui/input';
import { Textarea, TextareaInput } from '../../components/ui/textarea';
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

const NO_PRIORITY = 'none';
type PriorityChoice = KanbanTaskPriority | typeof NO_PRIORITY;

const isStatus = (value: string | undefined): value is KanbanTaskStatus => kanbanTaskStatuses.some((status) => status === value);

/** The task form: title, description (a subtask's prompt), due date, priority, workspace, and on creation the status. */
function TaskForm({ backendId, task, initialWorkspaceId, initialStatus }: {
  backendId: string;
  /** The task edited; a new one is created without. */
  task: KanbanTask | null;
  initialWorkspaceId: string;
  initialStatus: KanbanTaskStatus;
}) {
  const t = useT();
  const data = useBackendConversations(backendId);
  const workspaces = boardWorkspaces(data);
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [priority, setPriority] = useState<PriorityChoice>(task?.priority ?? NO_PRIORITY);
  const [status, setStatus] = useState<KanbanTaskStatus>(initialStatus);
  const [pickedWorkspace, setWorkspaceId] = useState(task?.workspaceId ?? initialWorkspaceId);
  // The list may load after the form opened: fall back to its first workspace.
  const workspaceId = task?.parentId || workspaces.some((workspace) => workspace.id === pickedWorkspace) ? pickedWorkspace : workspaces[0]?.id ?? '';
  const [error, setError] = useState('');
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
            <Button size="sm" variant="ghost" isDisabled={!title.trim() || !dueValid || !workspaceId} onPress={save}>
              <ButtonText className="font-semibold">{task ? t('common.save') : t('kanban.add')}</ButtonText>
            </Button>
          ),
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background-full"
        contentContainerClassName="gap-5 p-4 pb-10"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {error ? <Notice status="danger" description={error} /> : null}
        <Field label={t('kanban.titlePlaceholder')} isRequired>
          <Input>
            <InputField value={title} onChangeText={setTitle} placeholder={t('kanban.titlePlaceholder')} maxLength={KANBAN_TASK_TITLE_LIMIT} autoFocus={!task} returnKeyType="done" />
          </Input>
        </Field>
        <Field label={descriptionLabel}>
          <Textarea>
            <TextareaInput
              value={description}
              onChangeText={setDescription}
              placeholder={subtask ? t('kanban.promptPlaceholder') : t('kanban.descPlaceholder')}
              accessibilityLabel={descriptionLabel}
              maxLength={KANBAN_TASK_DESCRIPTION_LIMIT}
            />
          </Textarea>
        </Field>
        <Field label={t('kanban.dueDateAria')} error={dueValid ? '' : t('kanban.dueDateInvalid')}>
          <Input>
            <InputField
              value={dueDate}
              onChangeText={setDueDate}
              placeholder={t('kanban.dueDatePlaceholder')}
              accessibilityLabel={t('kanban.dueDate')}
              keyboardType="numbers-and-punctuation"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={10}
            />
          </Input>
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
      </ScrollView>
    </>
  );
}

/** Creates a task (`workspaceId` and `status` preset it) or edits one (`taskId`). */
export default function TaskFormScreen() {
  const params = useLocalSearchParams<{ backendId: string; taskId?: string; workspaceId?: string; status?: string }>();
  // The form starts from the task as it was when the screen opened.
  const [task] = useState(() => (params.taskId ? kanbanTasks.tasks(params.backendId).find((item) => item.id === params.taskId && !item.deletedAt) ?? null : null));
  if (params.taskId && !task) return <Redirect href="/kanban" />;
  return (
    <TaskForm
      backendId={params.backendId}
      task={task}
      initialWorkspaceId={params.workspaceId ?? ''}
      initialStatus={isStatus(params.status) ? params.status : 'planned'}
    />
  );
}
