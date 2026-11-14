import { Stack, router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Icon } from '../../components/icon';
import { BOARD_SORTS, STATUS_LABEL, boardWorkspaces, buildBoardColumns, type BoardColumn, type BoardSort } from '../../components/kanban/kanban-data';
import { PickerMenu } from '../../components/kanban/picker-menu';
import { DeleteTaskDialog, openTaskForm } from '../../components/kanban/task-actions';
import { TaskCard } from '../../components/kanban/task-card';
import { Notice } from '../../components/notice';
import { Button, ButtonText } from '../../components/ui/button';
import { Heading } from '../../components/ui/heading';
import { Tabs, TabsTrigger, TabsTriggerText } from '../../components/ui/tabs';
import { Text } from '../../components/ui/text';
import { useT } from '../../i18n';
import { isPaired } from '../../session/backends';
import { kanbanSubtasks, kanbanTasksForWorkspace, type KanbanTask, type KanbanTaskStatus } from '../../session/kanbanTasks';
import { useBackends } from '../../session/useBackends';
import { useBackendConversations } from '../../session/useConversations';
import { useKanbanSync, useKanbanTasks } from '../../session/useKanban';

/** The board shows its three columns side by side from this width (an iPad, a wide detail pane). */
const COLUMNS_MIN_WIDTH = 600;
const ALL = 'all';
const NO_SUBTASKS: KanbanTask[] = [];

const STATUS_DOT: Record<KanbanTaskStatus, string> = {
  planned: 'bg-text-tertiary',
  'in-progress': 'bg-accent-500',
  done: 'bg-success',
};

/** One status column: its cards in board order, or a hint when it is empty. */
function Column({ column, backendId, subtasks, workspaceNames, canShift, onOpen, onDelete }: {
  column: BoardColumn;
  backendId: string;
  subtasks: ReadonlyMap<string, KanbanTask[]>;
  workspaceNames: ReadonlyMap<string, string>;
  canShift: boolean;
  onOpen: (task: KanbanTask) => void;
  onDelete: (task: KanbanTask) => void;
}) {
  const t = useT();
  if (!column.tasks.length) {
    return <Text variant="body-2" tone="secondary" className="px-1 py-6 text-center">{t('kanban.noTasksYet')}</Text>;
  }
  return (
    <View className="gap-2">
      {column.tasks.map((task) => (
        <TaskCard
          key={task.id}
          backendId={backendId}
          task={task}
          subtasks={subtasks.get(task.id) ?? NO_SUBTASKS}
          workspaceName={workspaceNames.get(task.workspaceId) ?? ''}
          canShift={canShift}
          onOpen={onOpen}
          onDelete={onDelete}
        />
      ))}
    </View>
  );
}

/**
 * The plan (the desktop's Kanban board): one backend's tasks in status
 * columns, filtered by workspace and sorted manually, by priority, title or
 * due date. A wide pane shows the three columns side by side; a phone shows
 * one column at a time. Tasks move through their menu; there is no drag and
 * drop and no calendar view here.
 */
export default function KanbanScreen() {
  const t = useT();
  const { profiles } = useBackends();
  const paired = useMemo(() => profiles.filter((profile) => isPaired(profile) && !profile.disabled), [profiles]);
  const [picked, setPicked] = useState('');
  const backendId = paired.find((profile) => profile.id === picked)?.id ?? paired[0]?.id ?? '';
  const data = useBackendConversations(backendId);
  const tasks = useKanbanTasks(backendId);
  const sync = useKanbanSync(backendId);
  const [filter, setFilter] = useState(ALL);
  const [sort, setSort] = useState<BoardSort>('manual');
  const [showDone, setShowDone] = useState(true);
  const [page, setPage] = useState<KanbanTaskStatus>('planned');
  const [width, setWidth] = useState(0);
  const [deleting, setDeleting] = useState<KanbanTask | null>(null);

  const workspaces = useMemo(() => boardWorkspaces(data), [data]);
  const workspaceFilter = workspaces.some((workspace) => workspace.id === filter) ? filter : ALL;
  const workspaceNames = useMemo(() => new Map(workspaces.map((workspace) => [workspace.id, workspace.name])), [workspaces]);
  const columns = useMemo(() => {
    const groups = workspaces
      .filter((workspace) => workspaceFilter === ALL || workspace.id === workspaceFilter)
      .map((workspace) => ({ workspace, tasks: kanbanTasksForWorkspace(tasks, workspace.id) }));
    return buildBoardColumns(groups, sort).filter((column) => showDone || column.id !== 'done');
  }, [workspaces, workspaceFilter, tasks, sort, showDone]);
  const subtasks = useMemo(() => {
    const map = new Map<string, KanbanTask[]>();
    for (const task of tasks) {
      if (!task.parentId || task.deletedAt || map.has(task.parentId)) continue;
      map.set(task.parentId, kanbanSubtasks(tasks, task.parentId));
    }
    return map;
  }, [tasks]);
  const total = columns.reduce((count, column) => count + column.tasks.length, 0);
  const side = width >= COLUMNS_MIN_WIDTH;
  const current = columns.find((column) => column.id === page) ?? columns[0];

  const onOpen = useCallback((task: KanbanTask) => router.push({ pathname: '/kanban/task', params: { backendId, taskId: task.id } }), [backendId]);
  const onDelete = useCallback((task: KanbanTask) => setDeleting(task), []);
  const create = (status?: KanbanTaskStatus) => openTaskForm({
    backendId,
    ...(workspaceFilter !== ALL ? { workspaceId: workspaceFilter } : {}),
    ...(status ? { status } : {}),
  });
  const columnProps = { backendId, subtasks, workspaceNames, canShift: sort === 'manual', onOpen, onDelete };

  return (
    <>
      <Stack.Screen
        options={{
          title: t('sidebar.kanban'),
          headerRight: workspaces.length ? () => (
            <Button size="icon" variant="ghost" accessibilityLabel={t('kanban.newTask')} onPress={() => create(side ? undefined : current?.id)}>
              <Icon name="add" size={20} className="text-foreground-icon-primary" />
            </Button>
          ) : undefined,
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background-full"
        contentContainerClassName="gap-3 p-4 pb-10"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        <View className="flex-row flex-wrap items-center gap-2">
          {paired.length > 1 ? (
            <PickerMenu
              icon="server-outline"
              title={t('kanban.backend')}
              value={backendId}
              options={paired.map((profile) => ({ id: profile.id, label: profile.name }))}
              onChange={setPicked}
            />
          ) : null}
          <PickerMenu
            icon="funnel-outline"
            title={t('kanban.filter')}
            value={workspaceFilter}
            options={[{ id: ALL, label: t('kanban.allWorkspaces') }, ...workspaces.map((workspace) => ({ id: workspace.id, label: workspace.name }))]}
            onChange={setFilter}
            active={workspaceFilter !== ALL}
          />
          <PickerMenu
            icon="swap-vertical-outline"
            title={t('kanban.sort')}
            value={sort}
            options={BOARD_SORTS.map((option) => ({ id: option.id, label: t(option.label) }))}
            onChange={setSort}
            active={sort !== 'manual'}
          />
            <Button
              size="sm"
              variant={showDone ? 'secondary' : 'outline'}
              accessibilityState={{ selected: showDone }}
              onPress={() => setShowDone((value) => !value)}
            >
              <Icon name={showDone ? 'checkbox-outline' : 'square-outline'} size={14} className="text-foreground-icon-primary" />
              <ButtonText>{t('kanban.showDone')}</ButtonText>
            </Button>
            <Text variant="caption-1" tone="tertiary" className="ml-auto">{t('kanban.taskCount', { count: total })}</Text>
          </View>

          {!sync.supported ? <Notice description={t('kanban.localOnly')} /> : null}
          {sync.error ? <Notice status="danger" description={sync.error} /> : null}

          {!workspaces.length ? (
            <View className="items-center gap-3 py-16">
              <Icon name="folder-open-outline" size={40} className="text-foreground-icon-tertiary" />
              <Heading size="sm">{t('kanban.noWorkspaces')}</Heading>
              <Text variant="body-2" tone="secondary" className="text-center">{t('kanban.noWorkspacesHint')}</Text>
            </View>
          ) : side ? (
            <View className="flex-row items-start gap-3">
              {columns.map((column) => (
                <View key={column.id} className="flex-1 gap-2.5 rounded-2-5xl bg-background-secondary-default p-3" accessibilityLabel={t('kanban.columnRegion', { status: t(STATUS_LABEL[column.id]) })}>
                  <View className="flex-row items-center gap-2 px-1">
                    <View className={`size-2 rounded-full ${STATUS_DOT[column.id]}`} />
                    <Text variant="body" weight="medium" className="text-text-primary">{t(STATUS_LABEL[column.id])}</Text>
                    <View className="rounded-md bg-background-tertiary-default px-1.5 py-0.5">
                      <Text variant="caption-1" weight="medium" tone="secondary" className="tabular-nums">{column.tasks.length}</Text>
                    </View>
                    <View className="flex-1" />
                    <Button size="icon" variant="ghost" className="size-7 min-h-7 min-w-7 rounded-lg" accessibilityLabel={t('kanban.newTask')} onPress={() => create(column.id)}>
                      <Icon name="add" size={17} className="text-foreground-icon-secondary" />
                    </Button>
                  </View>
                  <Column column={column} {...columnProps} />
                </View>
              ))}
            </View>
        ) : current ? (
          <>
            <Tabs variant="pill" value={current.id} onValueChange={(value) => setPage(columns.find((column) => column.id === value)?.id ?? 'planned')}>
              {columns.map((column) => (
                <TabsTrigger key={column.id} value={column.id} className="flex-1">
                  <View className={`size-1.5 rounded-full ${STATUS_DOT[column.id]}`} />
                  <TabsTriggerText numberOfLines={1}>{t(STATUS_LABEL[column.id])}</TabsTriggerText>
                  <TabsTriggerText className="text-text-tertiary tabular-nums">{column.tasks.length}</TabsTriggerText>
                </TabsTrigger>
              ))}
            </Tabs>
            <View className="rounded-2-5xl bg-background-secondary-default p-2.5">
              <Column column={current} {...columnProps} />
            </View>
          </>
        ) : null}
      </ScrollView>
      <DeleteTaskDialog backendId={backendId} task={deleting} onClose={() => setDeleting(null)} />
    </>
  );
}
