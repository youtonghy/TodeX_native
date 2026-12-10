import { router } from 'expo-router';
import { useCallback } from 'react';
import type { ProviderDescriptor } from '@todex/protocol/v2';
import { useT } from '../../i18n';
import { conversationList, kanbanTasks, modelCatalog, taskScheduleDrafts } from '../../session';
import { pickSchedulableAgent } from '../../session/arrange';
import { composerDrafts, newDraftTarget } from '../../session/composerDrafts';
import { kanbanTaskCanStartConversation, kanbanTaskDraftText, kanbanTaskStatuses, type KanbanTask } from '../../session/kanbanTasks';
import { links } from '../../session/links';
import { newConversationAgent, resolveRunModes } from '../../session/models';
import { useFeatureEnabled } from '../../session/preferences';
import type { ScheduleAgentConfig } from '../../session/scheduleConfig';
import { supportsScheduledConversations } from '../../session/schedules';
import { smartWorkMode, smartWorkModeAvailable } from '../../session/smartWorkMode';
import { useStore } from '../../session/store';
import { Dialog } from '../dialog';
import { iconSource } from '../icon';
import { useOpenDetail } from '../layout/use-open-detail';
import { useNotify } from '../notify';
import { Menu, MenuContent, MenuItem, MenuSeparator } from '@todex/beui/beui/components/menu';
import { MenuButton } from '../menu-button';
import { STATUS_LABEL } from './kanban-data';
import { Button } from '@todex/beui/beui/components/button';

/** Opens a task's linked conversation in the detail pane (or pushed on a phone). */
export function useOpenTaskConversation(backendId: string): (conversationId: string) => void {
  const openDetail = useOpenDetail();
  return useCallback((conversationId: string) => {
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId } });
  }, [backendId, openDetail]);
}

function applyTaskDraftConfig(
  backendId: string,
  task: KanbanTask,
  config: ScheduleAgentConfig,
  providers: readonly ProviderDescriptor[],
): void {
  const provider = config.provider;
  const descriptor = providers.find((item) => item.id === provider);
  if (config.model !== undefined) {
    modelCatalog.remember(backendId, provider, {
      model: config.model,
      reasoningEffort: config.reasoningEffort ?? '',
    });
  }
  const fallbackModes = resolveRunModes(
    descriptor?.capabilities.permissionConfig,
    modelCatalog.rememberedRunModes(backendId, provider),
  );
  modelCatalog.rememberRunModes(backendId, provider, {
    permissionMode: config.permissionMode ?? fallbackModes.permissionMode,
    workMode: config.mode === 'plan' ? 'plan' : 'implement',
  });
  const target = newDraftTarget(task.workspaceId);
  if (config.mode === 'smart' && smartWorkModeAvailable(provider, descriptor?.capabilities.permissionConfig)) {
    smartWorkMode.startPlan(backendId, target, 0, false);
  } else {
    smartWorkMode.clearConversation(backendId, target);
  }
}

/** Opens a waiting task in the composer, reusing saved schedule draft agent/prompt when present. */
export function useOpenTaskDraft(backendId: string): (
  task: KanbanTask,
  options?: { config?: ScheduleAgentConfig; prompt?: string; schedule?: boolean },
) => void {
  const t = useT();
  const notify = useNotify();
  const openDetail = useOpenDetail();
  return useCallback((task: KanbanTask, options?: { config?: ScheduleAgentConfig; prompt?: string; schedule?: boolean }) => {
    const savedDraft = taskScheduleDrafts.get(backendId, task.id);
    const config = options?.config ?? savedDraft?.config;
    const { conversations } = conversationList.data(backendId);
    const providers = links.statuses.get()[backendId]?.providers ?? [];
    const provider = config?.provider
      ?? (options?.schedule
        ? pickSchedulableAgent(providers, conversations, task.workspaceId)
        : newConversationAgent({ providers, conversations, activeConversationId: null, workspaceId: task.workspaceId }));
    if (!provider) {
      notify(options?.schedule
        ? { status: 'warning', title: t('sess.scheduleNeedsUpgrade') }
        : { status: 'warning', title: t('alert.noAgent'), description: t('alert.noAgentHint') });
      return;
    }
    if (config) applyTaskDraftConfig(backendId, task, config, providers);
    const text = options?.prompt?.trim() || savedDraft?.prompt.trim() || kanbanTaskDraftText(task);
    composerDrafts.put(backendId, newDraftTarget(task.workspaceId), {
      text,
      ...(options?.schedule ? { schedule: true } : {}),
      onCreated: (conversationId) => {
        kanbanTasks.attachConversation(backendId, task.id, conversationId);
        taskScheduleDrafts.clear(backendId, task.id);
      },
    });
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: 'new', workspaceId: task.workspaceId, provider } });
  }, [backendId, notify, openDetail, t]);
}

/**
 * Starts a task's conversation as the desktop's KanbanPanel does: a new
 * draft in the task's workspace with the agent a workspace row's `+` would
 * pick, its composer prefilled with the task's draft text. The draft becomes
 * a conversation on its first message; that conversation is then linked to
 * the task.
 */
export function useStartTaskConversation(backendId: string): (task: KanbanTask) => void {
  const openDraft = useOpenTaskDraft(backendId);
  return useCallback((task: KanbanTask) => {
    openDraft(task);
  }, [openDraft]);
}

/** Whether a task can offer "Schedule send…" from the Plan board or task details (matches the desktop's `canSchedule`). */
export function useCanScheduleTask(backendId: string, task: KanbanTask): boolean {
  const scheduledFeature = useFeatureEnabled('scheduledConversations');
  const canStart = useStore(kanbanTasks.byBackend, (all) => kanbanTaskCanStartConversation(task, all[backendId] ?? []));
  const hasSchedulable = useStore(links.statuses, (all) => (all[backendId]?.providers ?? []).some((provider) => supportsScheduledConversations([provider], provider.id)));
  return scheduledFeature && canStart && task.schedule?.status !== 'pending' && hasSchedulable;
}

/**
 * Starts a task's conversation with its draft text prefilled and the composer's
 * schedule time picker opened right away (the desktop's `startTaskConversation` +
 * `requestComposerSchedule`).
 */
export function useScheduleTaskConversation(backendId: string): (task: KanbanTask) => void {
  const openDraft = useOpenTaskDraft(backendId);
  return useCallback((task: KanbanTask) => {
    openDraft(task, { schedule: true });
  }, [openDraft]);
}

/**
 * Writes a task's draft text into a linked conversation's composer, on a
 * line of its own after what is there, and opens it (the desktop card
 * menu's "Write to chat draft").
 */
export function useDraftToTaskConversation(backendId: string): (task: KanbanTask, conversationId: string) => void {
  const open = useOpenTaskConversation(backendId);
  return useCallback((task: KanbanTask, conversationId: string) => {
    composerDrafts.append(backendId, conversationId, kanbanTaskDraftText(task), { line: true });
    open(conversationId);
  }, [backendId, open]);
}

/**
 * Opens the create form (with the workspace and status to start from) or the
 * edit form of a task. A new task without `backendId` goes to a workspace of
 * any backend the plan shows.
 */
export function openTaskForm(params: { backendId?: string; taskId?: string; workspaceId?: string; status?: string; dueDate?: string }): void {
  router.push({ pathname: '/kanban/edit', params });
}

/**
 * A task's menu (the desktop's card menu without drag and drop): move to
 * another status, one place up or down in the manual order, schedule send, edit, delete.
 */
export function TaskActionsMenu({ backendId, task, canShift, onDelete }: {
  backendId: string;
  task: KanbanTask;
  /** Up and down apply to the manual order only. */
  canShift: boolean;
  onDelete: (task: KanbanTask) => void;
}) {
  const t = useT();
  const canSchedule = useCanScheduleTask(backendId, task);
  const scheduleTask = useScheduleTaskConversation(backendId);
  const pendingLegacy = task.schedule?.status === 'pending';
  return (
    <Menu>
      <MenuButton size="icon" variant="ghost" className="-my-1.5 -mr-1.5" accessibilityLabel={t('kanban.taskActions')} icon={iconSource('ellipsis-horizontal')} />
      <MenuContent align="end" width={224}>
        {kanbanTaskStatuses.filter((status) => status !== task.status).map((status) => (
          <MenuItem key={status} icon={iconSource('arrow-forward')} onSelect={() => kanbanTasks.setStatus(backendId, task.id, status)}>
            {t('kanban.moveTo', { status: t(STATUS_LABEL[status]) })}
          </MenuItem>
        ))}
        {canShift ? <MenuSeparator /> : null}
        {canShift ? <MenuItem icon={iconSource('arrow-up')} onSelect={() => kanbanTasks.shift(backendId, task.id, -1)}>{t('kanban.moveUp')}</MenuItem> : null}
        {canShift ? <MenuItem icon={iconSource('arrow-down')} onSelect={() => kanbanTasks.shift(backendId, task.id, 1)}>{t('kanban.moveDown')}</MenuItem> : null}
        {canSchedule || pendingLegacy ? <MenuSeparator /> : null}
        {canSchedule ? <MenuItem icon={iconSource('timer-outline')} onSelect={() => scheduleTask(task)}>{t('kanban.schedule')}</MenuItem> : null}
        {pendingLegacy ? <MenuItem icon={iconSource('close')} onSelect={() => kanbanTasks.cancelSchedule(backendId, task.id)}>{t('kanban.scheduleCancel')}</MenuItem> : null}
        <MenuSeparator />
        <MenuItem icon={iconSource('create-outline')} onSelect={() => openTaskForm({ backendId, taskId: task.id })}>{t('kanban.edit')}</MenuItem>
        <MenuItem icon={iconSource('trash-outline')} destructive onSelect={() => onDelete(task)}>{t('kanban.delete')}</MenuItem>
      </MenuContent>
    </Menu>
  );
}

/** Asks before deleting a task with its subtasks. */
export function DeleteTaskDialog({ backendId, task, onClose, onDeleted }: {
  backendId: string;
  task: KanbanTask | null;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const t = useT();
  return (
    <Dialog
      isOpen={task !== null}
      onClose={onClose}
      title={t('kanban.delete')}
      description={task ? t('kanban.deleteConfirm', { title: task.title }) : undefined}
      actions={(
        <>
          <Button variant="ghost" size="sm" onPress={onClose}>{t('common.cancel')}</Button>
          <Button variant="destructive" size="sm" onPress={() => {
              if (task) kanbanTasks.remove(backendId, task.id);
              onClose();
              onDeleted?.();
            }}>{t('common.delete')}</Button>
        </>
      )}
    />
  );
}
