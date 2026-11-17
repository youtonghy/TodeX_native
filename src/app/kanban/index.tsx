import { Stack, router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Icon, iconSource } from '../../components/icon';
import { BOARD_SORTS, STATUS_LABEL, boardWorkspaces, buildBoardColumns, type BoardColumn, type BoardSort } from '../../components/kanban/kanban-data';
import { PickerMenu } from '../../components/kanban/picker-menu';
import { DeleteTaskDialog, openTaskForm } from '../../components/kanban/task-actions';
import { PlanAgenda } from '../../components/kanban/plan-agenda';
import { TaskCard } from '../../components/kanban/task-card';
import { useOpenDetail } from '../../components/layout/use-open-detail';
import { Notice } from '../../components/notice';
import { Tabs, TabsList, TabsTrigger } from '../../components/beui/beui/components/tabs';
import { useT } from '../../i18n';
import { isPaired } from '../../session/backends';
import { kanbanSubtasks, kanbanTasksForWorkspace, type KanbanTask, type KanbanTaskStatus } from '../../session/kanbanTasks';
import { useBackends } from '../../session/useBackends';
import { useBackendConversations } from '../../session/useConversations';
import { useKanbanSync, useKanbanTasks, useWatchKanban } from '../../session/useKanban';
import { Button } from '../../components/beui/beui/components/button';
import { Heading, Text } from '../../components/text';

/** The board shows its three columns side by side from this width (an iPad, a wide detail pane). */
const COLUMNS_MIN_WIDTH = 600;
const ALL = 'all';
const NO_SUBTASKS: KanbanTask[] = [];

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
    return <Text size="sm" className="px-1 py-6 text-center text-muted">{t('kanban.noTasksYet')}</Text>;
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
  useWatchKanban();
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
  const [view, setView] = useState<'board' | 'calendar'>('board');
  const openDetail = useOpenDetail();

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
          // The agenda scrolls its own list under its week strip, so the header stays solid.
          headerTransparent: view === 'calendar' ? false : undefined,
          headerRight: () => (
            <View className="flex-row items-center">
              <Button
                size="icon"
                variant="ghost"
                accessibilityLabel={view === 'board' ? t('kanban.viewCalendar') : t('kanban.viewBoard')}
                onPress={() => setView((current) => (current === 'board' ? 'calendar' : 'board'))}
                icon={iconSource(view === 'board' ? 'calendar-outline' : 'albums-outline')}
              />
              {workspaces.length && view === 'board' ? (
                <Button size="icon" variant="ghost" accessibilityLabel={t('kanban.newTask')} onPress={() => create(side ? undefined : current?.id)} icon={iconSource('add')} />
              ) : null}
            </View>
          ),
        }}
      />
      {view === 'calendar' ? (
        <PlanAgenda
          tasks={tasks}
          conversations={data.conversations}
          onOpenTask={(taskId) => router.push({ pathname: '/kanban/task', params: { backendId, taskId } })}
          onOpenConversation={(owner, conversationId) => openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: owner, conversationId } })}
          onAdd={(dueDate) => openTaskForm({ backendId, ...(workspaceFilter !== ALL ? { workspaceId: workspaceFilter } : {}), dueDate })}
        />
      ) : (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background"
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
          <Button size="sm" variant={showDone ? 'secondary' : 'outline'} accessibilityState={{ selected: showDone }} onPress={() => setShowDone((value) => !value)} startIcon={iconSource(showDone ? 'checkbox-outline' : 'square-outline')}>{t('kanban.showDone')}</Button>
          <Text size="xs" className="ml-auto text-muted">{t('kanban.taskCount', { count: total })}</Text>
        </View>

        {!sync.supported ? <Notice description={t('kanban.localOnly')} /> : null}
        {sync.error ? <Notice status="danger" description={sync.error} /> : null}

        {!workspaces.length ? (
          <View className="items-center gap-3 py-16">
            <Icon name="folder-open-outline" size={40} className="text-muted" />
            <Heading size="sm">{t('kanban.noWorkspaces')}</Heading>
            <Text size="sm" className="text-center text-muted">{t('kanban.noWorkspacesHint')}</Text>
          </View>
        ) : side ? (
          <View className="flex-row items-start gap-3">
            {columns.map((column) => (
              <View key={column.id} className="flex-1 gap-2 rounded-xl bg-surface/40 p-2" accessibilityLabel={t('kanban.columnRegion', { status: t(STATUS_LABEL[column.id]) })}>
                <View className="flex-row items-center gap-2 px-1">
                  <Text size="sm" className="font-semibold text-foreground">{t(STATUS_LABEL[column.id])}</Text>
                  <Text size="xs" className="flex-1 tabular-nums text-muted">{column.tasks.length}</Text>
                  <Button size="icon" variant="ghost" className="-my-1" accessibilityLabel={t('kanban.newTask')} onPress={() => create(column.id)} icon={iconSource('add')} />
                </View>
                <Column column={column} {...columnProps} />
              </View>
            ))}
          </View>
        ) : current ? (
          <>
            <Tabs value={current.id} onValueChange={(value) => setPage(columns.find((column) => column.id === value)?.id ?? 'planned')} variant="segment">
              <TabsList>
                {columns.map((column) => (
                  <TabsTrigger key={column.id} value={column.id} className="flex-1">
                    {`${t(STATUS_LABEL[column.id])} ${column.tasks.length}`}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
            <Column column={current} {...columnProps} />
          </>
        ) : null}
      </ScrollView>
      )}
      <DeleteTaskDialog backendId={backendId} task={deleting} onClose={() => setDeleting(null)} />
    </>
  );
}
