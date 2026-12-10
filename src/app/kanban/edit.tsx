import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { View, type TextInputInstance } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { Field } from '../../components/field';
import { ChoiceChips } from '../../components/kanban/choice-chips';
import { PRIORITY_LABEL, STATUS_LABEL, validDueDate, workspaceKey } from '../../components/kanban/kanban-data';
import { usePlanBackends, usePlanWorkspaces } from '../../components/kanban/use-plan-data';
import { Notice } from '../../components/notice';
import { SearchInput } from '../../components/search-input';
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
import { planningRanges, rangeDayCount } from '../../session/planCalendar';
import { Button } from '@todex/beui/beui/components/button';
import { Input } from '@todex/beui/beui/components/input';
import { TextArea } from '../../components/text-area';
import { Switch } from '@todex/beui/beui/components/switch';
import { Text } from '../../components/text';
import { iconSource } from '../../components/icon';

const NO_PRIORITY = 'none';
type PriorityChoice = KanbanTaskPriority | typeof NO_PRIORITY;

const isStatus = (value: string | undefined): value is KanbanTaskStatus => kanbanTaskStatuses.some((status) => status === value);

/**
 * The task form: title, description (a subtask's prompt), date range (the
 * desktop's quick ranges or typed dates), priority, workspace, and on
 * creation the status. Without `backendId` a new task can go to a workspace
 * of any backend (the plan showing every backend's), which picks its backend.
 */
function TaskForm({ backendId, task, initialWorkspaceId, initialStatus, initialDueDate }: {
  /** '' for a new task on any backend. */
  backendId: string;
  /** The task edited; a new one is created without. */
  task: KanbanTask | null;
  initialWorkspaceId: string;
  initialStatus: KanbanTaskStatus;
  /** A new task's due date (the plan's agenda adds one on the day picked). */
  initialDueDate: string;
}) {
  const t = useT();
  const profiles = usePlanBackends();
  const backendIds = useMemo(() => (backendId ? [backendId] : profiles.map((profile) => profile.id)), [backendId, profiles]);
  const workspaces = usePlanWorkspaces(backendIds, profiles);
  const [title, setTitle] = useState(task?.title ?? '');
  const [description, setDescription] = useState(task?.description ?? '');
  const [startDate, setStartDate] = useState(task?.startDate ?? '');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? initialDueDate);
  const [priority, setPriority] = useState<PriorityChoice>(task?.priority ?? NO_PRIORITY);
  const [status, setStatus] = useState<KanbanTaskStatus>(initialStatus);
  // Workspaces are picked by `workspaceKey`: ids are unique per backend only.
  const [pickedWorkspace, setWorkspaceKey] = useState(task ? workspaceKey(backendId, task.workspaceId) : initialWorkspaceId ? workspaceKey(backendId, initialWorkspaceId) : '');
  // The list may load after the form opened: fall back to its first workspace.
  const workspace = workspaces.find((item) => workspaceKey(item.backendId, item.id) === pickedWorkspace) ?? (task?.parentId ? undefined : workspaces[0]);
  const workspaceId = task?.parentId ? task.workspaceId : workspace?.id ?? '';
  const targetBackend = backendId || workspace?.backendId || '';
  const [error, setError] = useState('');
  // The desktop create form's "Keep creating": the form stays for the next task.
  const [keepCreating, setKeepCreating] = useState(false);
  const [workspaceQuery, setWorkspaceQuery] = useState('');
  const titleRef = useRef<TextInputInstance>(null);
  const filteredWorkspaces = useMemo(() => {
    const needle = workspaceQuery.trim().toLowerCase();
    if (!needle) return workspaces;
    return workspaces.filter((item) => item.name.toLowerCase().includes(needle));
  }, [workspaceQuery, workspaces]);
  const subtask = Boolean(task?.parentId);
  const dueValid = validDueDate(dueDate.trim());
  const start = startDate.trim();
  // A start needs a due date on or after it (one on the due date is a one-day task).
  const startValid = !start || (validDueDate(start) && Boolean(dueDate.trim()) && start <= dueDate.trim());
  const valid = Boolean(title.trim()) && dueValid && startValid && Boolean(workspaceId) && Boolean(targetBackend);
  const days = dueValid && startValid ? rangeDayCount({ startDate: start, dueDate: dueDate.trim() }) : 0;

  const save = () => {
    const due = dueDate.trim();
    const chosenPriority = priority === NO_PRIORITY ? null : priority;
    if (!valid) return;
    if (task) {
      kanbanTasks.rename(backendId, task.id, title);
      kanbanTasks.updateDetails(backendId, task.id, { description, startDate: start, dueDate: due });
      kanbanTasks.setPriority(backendId, task.id, chosenPriority);
      // A subtask stays with its parent; a task moves with its subtasks, to the end of its status group.
      if (!subtask && workspaceId !== task.workspaceId) {
        kanbanTasks.move(backendId, [task.id], { workspaceId, status: task.status, index: Number.MAX_SAFE_INTEGER });
      }
    } else {
      const created = kanbanTasks.add(targetBackend, workspaceId, title, { description, startDate: start, dueDate: due, ...(chosenPriority ? { priority: chosenPriority } : {}) });
      if (!created) {
        setError(t('kanban.taskLimit', { limit: KANBAN_TASK_LIMIT }));
        return;
      }
      if (status !== 'planned') kanbanTasks.setStatus(targetBackend, created.id, status);
      if (keepCreating) {
        setTitle('');
        setDescription('');
        setStartDate('');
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
            <Button className="self-center" size="sm" variant="ghost" disabled={!valid} onPress={save}>{task ? t('common.save') : t('kanban.add')}</Button>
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
        <Field label={t('kanban.dateRange')}>
          <View className="gap-3">
            <View className="flex-row flex-wrap gap-2">
              {planningRanges(new Date()).map((range) => {
                const picked = range.startDate === start && range.dueDate === dueDate.trim();
                return (
                  <Button
                    key={range.id}
                    size="sm"
                    variant={picked ? 'primary' : 'outline'}
                    accessibilityState={{ selected: picked }}
                    onPress={() => {
                      setStartDate(range.startDate);
                      setDueDate(range.dueDate);
                    }}
                  >
                    {t(range.label)}
                  </Button>
                );
              })}
              {start || dueDate ? (
                <Button size="sm" variant="ghost" onPress={() => {
                  setStartDate('');
                  setDueDate('');
                }} startIcon={iconSource('close')}>{t('kanban.clearDateRange')}</Button>
              ) : null}
            </View>
            <View className="flex-row gap-3">
              <Field label={t('kanban.startDate')} className="flex-1" error={startValid ? '' : t('kanban.startDateInvalid')}>
                <Input value={startDate} onChangeText={setStartDate} placeholder={t('kanban.dueDatePlaceholder')} accessibilityLabel={t('kanban.startDate')} keyboardType="numbers-and-punctuation" autoCapitalize="none" autoCorrect={false} maxLength={10} />
              </Field>
              <Field label={t('kanban.dueDate')} className="flex-1" error={dueValid ? '' : t('kanban.dueDateInvalid')}>
                <Input value={dueDate} onChangeText={setDueDate} placeholder={t('kanban.dueDatePlaceholder')} accessibilityLabel={t('kanban.dueDate')} keyboardType="numbers-and-punctuation" autoCapitalize="none" autoCorrect={false} maxLength={10} />
              </Field>
            </View>
            {days > 1 ? <Text size="xs" className="text-muted">{t('kanban.rangeDays', { count: days })}</Text> : null}
          </View>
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
              <View className="gap-2">
                <SearchInput
                  value={workspaceQuery}
                  onChangeText={setWorkspaceQuery}
                  placeholder={t('kanban.searchWorkspace')}
                />
                {filteredWorkspaces.length ? (
                  <ChoiceChips
                    label={t('kanban.workspace')}
                    value={workspace ? workspaceKey(workspace.backendId, workspace.id) : ''}
                    onChange={setWorkspaceKey}
                    // A task stays on its backend: editing offers that backend's workspaces only.
                    options={filteredWorkspaces.map((item) => ({ id: workspaceKey(item.backendId, item.id), label: item.name }))}
                  />
                ) : (
                  <Notice description={t('kanban.noMatchingWorkspace')} />
                )}
              </View>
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
  const params = useLocalSearchParams<{ backendId?: string; taskId?: string; workspaceId?: string; status?: string; dueDate?: string }>();
  // The form starts from the task as it was when the screen opened.
  const backendId = params.backendId ?? '';
  const [task] = useState(() => (params.taskId && backendId ? kanbanTasks.tasks(backendId).find((item) => item.id === params.taskId && !item.deletedAt) ?? null : null));
  if (params.taskId && !task) return <Redirect href="/kanban" />;
  return (
    <TaskForm
      backendId={backendId}
      task={task}
      initialWorkspaceId={params.workspaceId ?? ''}
      initialStatus={isStatus(params.status) ? params.status : 'planned'}
      initialDueDate={params.dueDate ?? ''}
    />
  );
}
