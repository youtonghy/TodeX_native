import { router } from 'expo-router';
import { useCallback } from 'react';
import { useT } from '../../i18n';
import { conversationList, kanbanTasks } from '../../session';
import { composerDrafts, newDraftTarget } from '../../session/composerDrafts';
import { kanbanTaskDraftText, kanbanTaskStatuses, type KanbanTask } from '../../session/kanbanTasks';
import { links } from '../../session/links';
import { newConversationAgent } from '../../session/models';
import { Dialog } from '../dialog';
import { Icon } from '../icon';
import { useOpenDetail } from '../layout/use-open-detail';
import { useNotify } from '../notify';
import { Button, ButtonText } from '../ui/button';
import { Menu, MenuItem, MenuItemLabel, MenuSeparator } from '../ui/menu';
import { STATUS_LABEL } from './kanban-data';

/** Opens a task's linked conversation in the detail pane (or pushed on a phone). */
export function useOpenTaskConversation(backendId: string): (conversationId: string) => void {
  const openDetail = useOpenDetail();
  return useCallback((conversationId: string) => {
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId } });
  }, [backendId, openDetail]);
}

/**
 * Starts a task's conversation as the desktop's KanbanPanel does: a new
 * draft in the task's workspace with the agent a workspace row's `+` would
 * pick, its composer prefilled with the task's draft text. The draft becomes
 * a conversation on its first message; that conversation is then linked to
 * the task.
 */
export function useStartTaskConversation(backendId: string): (task: KanbanTask) => void {
  const t = useT();
  const notify = useNotify();
  const openDetail = useOpenDetail();
  return useCallback((task: KanbanTask) => {
    const { conversations } = conversationList.data(backendId);
    const providers = links.statuses.get()[backendId]?.providers ?? [];
    const provider = newConversationAgent({ providers, conversations, activeConversationId: null, workspaceId: task.workspaceId });
    if (!provider) {
      notify({ status: 'warning', title: t('alert.noAgent'), description: t('alert.noAgentHint') });
      return;
    }
    composerDrafts.put(backendId, newDraftTarget(task.workspaceId), {
      text: kanbanTaskDraftText(task),
      onCreated: (conversationId) => kanbanTasks.attachConversation(backendId, task.id, conversationId),
    });
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: 'new', workspaceId: task.workspaceId, provider } });
  }, [backendId, notify, openDetail, t]);
}

/** Opens the create form (with the workspace and status to start from) or the edit form of a task. */
export function openTaskForm(params: { backendId: string; taskId?: string; workspaceId?: string; status?: string }): void {
  router.push({ pathname: '/kanban/edit', params });
}

/**
 * A task's menu (the desktop's card menu without drag and drop): move to
 * another status, one place up or down in the manual order, edit, delete.
 */
export function TaskActionsMenu({ backendId, task, canShift, onDelete }: {
  backendId: string;
  task: KanbanTask;
  /** Up and down apply to the manual order only. */
  canShift: boolean;
  onDelete: (task: KanbanTask) => void;
}) {
  const t = useT();
  return (
    <Menu
      placement="bottom right"
      className="w-56"
      trigger={(triggerProps) => (
        <Button {...triggerProps} size="icon" variant="ghost" className="-my-1.5 -mr-1.5" accessibilityLabel={t('kanban.taskActions')}>
          <Icon name="ellipsis-horizontal" size={18} className="text-text-secondary" />
        </Button>
      )}
    >
      {kanbanTaskStatuses.filter((status) => status !== task.status).map((status) => (
        <MenuItem key={status} textValue={t('kanban.moveTo', { status: t(STATUS_LABEL[status]) })} onPress={() => kanbanTasks.setStatus(backendId, task.id, status)} className="min-w-0 gap-2.5 px-3 py-2.5">
          <Icon name="arrow-forward" size={16} className="text-text-primary" />
          <MenuItemLabel className="text-sm">{t('kanban.moveTo', { status: t(STATUS_LABEL[status]) })}</MenuItemLabel>
        </MenuItem>
      ))}
      {canShift ? <MenuSeparator key="shift-separator" className="my-1" /> : null}
      {canShift ? (
        <MenuItem key="up" textValue={t('kanban.moveUp')} onPress={() => kanbanTasks.shift(backendId, task.id, -1)} className="min-w-0 gap-2.5 px-3 py-2.5">
          <Icon name="arrow-up" size={16} className="text-text-primary" />
          <MenuItemLabel className="text-sm">{t('kanban.moveUp')}</MenuItemLabel>
        </MenuItem>
      ) : null}
      {canShift ? (
        <MenuItem key="down" textValue={t('kanban.moveDown')} onPress={() => kanbanTasks.shift(backendId, task.id, 1)} className="min-w-0 gap-2.5 px-3 py-2.5">
          <Icon name="arrow-down" size={16} className="text-text-primary" />
          <MenuItemLabel className="text-sm">{t('kanban.moveDown')}</MenuItemLabel>
        </MenuItem>
      ) : null}
      <MenuSeparator key="edit-separator" className="my-1" />
      <MenuItem key="edit" textValue={t('kanban.edit')} onPress={() => openTaskForm({ backendId, taskId: task.id })} className="min-w-0 gap-2.5 px-3 py-2.5">
        <Icon name="create-outline" size={16} className="text-text-primary" />
        <MenuItemLabel className="text-sm">{t('kanban.edit')}</MenuItemLabel>
      </MenuItem>
      <MenuItem key="delete" textValue={t('kanban.delete')} onPress={() => onDelete(task)} className="min-w-0 gap-2.5 px-3 py-2.5">
        <Icon name="trash-outline" size={16} className="text-destructive" />
        <MenuItemLabel className="text-sm text-destructive">{t('kanban.delete')}</MenuItemLabel>
      </MenuItem>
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
          <Button variant="ghost" size="sm" onPress={onClose}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button
            variant="destructive"
            size="sm"
            onPress={() => {
              if (task) kanbanTasks.remove(backendId, task.id);
              onClose();
              onDeleted?.();
            }}
          >
            <ButtonText>{t('common.delete')}</ButtonText>
          </Button>
        </>
      )}
    />
  );
}
