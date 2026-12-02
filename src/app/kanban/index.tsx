import { Stack, router } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, iconSource } from '../../components/icon';
import { BOARD_SORTS, STATUS_LABEL, buildBoardColumns, validDueDate, workspaceKey, type BoardColumn, type BoardSort } from '../../components/kanban/kanban-data';
import { monthTitle } from '../../components/kanban/calendar-format';
import { PickerMenu } from '../../components/kanban/picker-menu';
import { DeleteTaskDialog, openTaskForm } from '../../components/kanban/task-actions';
import { PlanAgenda } from '../../components/kanban/plan-agenda';
import { PlanMonth } from '../../components/kanban/plan-month';
import { TaskCard } from '../../components/kanban/task-card';
import { ALL_BACKENDS, usePlanBackends, usePlanTasks, usePlanWorkspaces } from '../../components/kanban/use-plan-data';
import { Dialog } from '../../components/dialog';
import { useOpenDetail } from '../../components/layout/use-open-detail';
import { MenuButton } from '../../components/menu-button';
import { Notice } from '../../components/notice';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { Menu, MenuCheckboxItem, MenuContent } from '@todex/beui/beui/components/menu';
import { Input } from '@todex/beui/beui/components/input';
import { useLocale, useT } from '../../i18n';
import { kanbanTasks } from '../../session';
import { kanbanSubtasks, kanbanTasksForWorkspace, type KanbanTask, type KanbanTaskStatus } from '../../session/kanbanTasks';
import { addDays, isoDay, mondayOf, parseDay, shortDay, type PlanTask } from '../../session/planCalendar';
import { useStore } from '../../session/store';
import { useWatchKanban } from '../../session/useKanban';
import { Button } from '@todex/beui/beui/components/button';
import { Heading, Text } from '../../components/text';

/** The board shows its three columns side by side from this width (an iPad, a wide detail pane). */
const COLUMNS_MIN_WIDTH = 600;
/** A column's width when the board does not fill a wide screen (the desktop's 273 px). */
const COLUMN_WIDTH = 273;
const ALL = 'all';
const NO_TASKS: KanbanTask[] = [];

type PlanView = 'board' | 'calendar';
type CalendarMode = 'week' | 'month';
type Deleting = { backendId: string; task: KanbanTask } | null;

/** One status column: its cards in board order, or a hint when it is empty. */
function Column({ column, subtasks, workspaceNames, canShift, onOpen, onDelete }: {
  column: BoardColumn;
  /** Keyed by `workspaceKey(backendId, parentId)`. */
  subtasks: ReadonlyMap<string, KanbanTask[]>;
  workspaceNames: ReadonlyMap<string, string>;
  canShift: boolean;
  onOpen: (backendId: string, task: KanbanTask) => void;
  onDelete: (backendId: string, task: KanbanTask) => void;
}) {
  const t = useT();
  if (!column.tasks.length) {
    return <Text size="sm" className="px-1 py-6 text-center text-muted">{t('kanban.noTasksYet')}</Text>;
  }
  return (
    <View className="gap-2">
      {column.tasks.map(({ backendId, task }) => (
        <TaskCard
          key={`${backendId}:${task.id}`}
          backendId={backendId}
          task={task}
          subtasks={subtasks.get(workspaceKey(backendId, task.id)) ?? NO_TASKS}
          workspaceName={workspaceNames.get(workspaceKey(backendId, task.workspaceId)) ?? ''}
          canShift={canShift}
          onOpen={onOpen}
          onDelete={onDelete}
        />
      ))}
    </View>
  );
}

/** Asks for a date to jump to (the desktop month switcher's "Jump to date"). */
function JumpDialog({ isOpen, onClose, onJump }: { isOpen: boolean; onClose: () => void; onJump: (day: Date) => void }) {
  const t = useT();
  const [text, setText] = useState('');
  const day = parseDay(text.trim());
  const go = () => {
    if (!day) return;
    onJump(day);
    setText('');
    onClose();
  };
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={t('kanban.calendarJump')}
      actions={(
        <>
          <Button variant="ghost" size="sm" onPress={onClose}>{t('common.cancel')}</Button>
          <Button size="sm" disabled={!day} onPress={go}>{t('kanban.calendarJumpGo')}</Button>
        </>
      )}
    >
      <Input
        value={text}
        onChangeText={setText}
        placeholder={t('kanban.dueDatePlaceholder')}
        accessibilityLabel={t('kanban.calendarJump')}
        keyboardType="numbers-and-punctuation"
        autoCapitalize="none"
        autoCorrect={false}
        maxLength={10}
        autoFocus
        returnKeyType="go"
        onSubmitEditing={go}
      />
      {text.trim() && !validDueDate(text.trim()) ? <Text size="xs" className="text-destructive">{t('kanban.dueDateInvalid')}</Text> : null}
    </Dialog>
  );
}

/**
 * The plan (the desktop's KanbanPanel over the BoardUI project board): every
 * backend's tasks, or one backend's (`kanban.allBackends`), in status
 * columns, filtered by workspace and sorted manually, by priority, title or
 * due date. A wide pane shows the three columns side by side, filling the
 * width or at the desktop's column width (Display → Fill wide screens), a
 * phone one column at a time. The calendar shows the week's agenda or the
 * month's grid, each navigable to other weeks and months. Each backend syncs
 * its own tasks as before. Tasks move through their menu; there is no drag
 * and drop.
 */
export default function KanbanScreen() {
  useWatchKanban();
  const t = useT();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const paired = usePlanBackends();
  // The desktop's KanbanPanel starts on every backend.
  const [backendFilter, setBackendFilter] = useState(ALL_BACKENDS);
  const filteredBackend = paired.some((profile) => profile.id === backendFilter) ? backendFilter : ALL_BACKENDS;
  const backendIds = useMemo(
    () => (filteredBackend === ALL_BACKENDS ? paired.map((profile) => profile.id) : [filteredBackend]),
    [filteredBackend, paired],
  );
  const workspaces = usePlanWorkspaces(backendIds, paired);
  const tasks = usePlanTasks(backendIds);
  const syncs = useStore(kanbanTasks.sync);
  const [filter, setFilter] = useState(ALL);
  const [sort, setSort] = useState<BoardSort>('manual');
  const [showDone, setShowDone] = useState(true);
  const [fillColumns, setFillColumns] = useState(true);
  const [page, setPage] = useState<KanbanTaskStatus>('planned');
  const [width, setWidth] = useState(0);
  const [deleting, setDeleting] = useState<Deleting>(null);
  const [view, setView] = useState<PlanView>('board');
  const [mode, setMode] = useState<CalendarMode>('week');
  const [week, setWeek] = useState(() => mondayOf(new Date()));
  const [month, setMonth] = useState(() => ({ year: new Date().getFullYear(), month: new Date().getMonth() }));
  const [pickedDay, setPickedDay] = useState('');
  const [jumping, setJumping] = useState(false);
  const openDetail = useOpenDetail();

  const workspaceFilter = workspaces.some((workspace) => workspaceKey(workspace.backendId, workspace.id) === filter) ? filter : ALL;
  const filteredWorkspace = workspaces.find((workspace) => workspaceKey(workspace.backendId, workspace.id) === workspaceFilter);
  const workspaceNames = useMemo(() => new Map(workspaces.map((workspace) => [workspaceKey(workspace.backendId, workspace.id), workspace.name])), [workspaces]);
  const tasksByBackend = useMemo(() => {
    const map = new Map<string, KanbanTask[]>();
    for (const { backendId, task } of tasks) {
      const list = map.get(backendId);
      if (list) list.push(task);
      else map.set(backendId, [task]);
    }
    return map;
  }, [tasks]);
  const columns = useMemo(() => {
    const groups = workspaces
      .filter((workspace) => workspaceFilter === ALL || workspaceKey(workspace.backendId, workspace.id) === workspaceFilter)
      .map((workspace) => ({ workspace, tasks: kanbanTasksForWorkspace(tasksByBackend.get(workspace.backendId) ?? NO_TASKS, workspace.id) }));
    return buildBoardColumns(groups, sort).filter((column) => showDone || column.id !== 'done');
  }, [workspaces, workspaceFilter, tasksByBackend, sort, showDone]);
  const subtasks = useMemo(() => {
    const map = new Map<string, KanbanTask[]>();
    for (const [backendId, list] of tasksByBackend) {
      for (const task of list) {
        if (!task.parentId || task.deletedAt) continue;
        const key = workspaceKey(backendId, task.parentId);
        if (!map.has(key)) map.set(key, kanbanSubtasks(list, task.parentId));
      }
    }
    return map;
  }, [tasksByBackend]);
  // The calendar also places subtasks, which often carry the schedules (the desktop's `calendarTasks`).
  const calendarTasks = useMemo<PlanTask[]>(() => (view !== 'calendar' ? [] : columns.flatMap((column) => column.tasks).flatMap((entry) => [
    entry,
    ...(subtasks.get(workspaceKey(entry.backendId, entry.task.id)) ?? NO_TASKS)
      .filter((subtask) => showDone || subtask.status !== 'done')
      .map((subtask) => ({ backendId: entry.backendId, task: subtask })),
  ])), [view, columns, subtasks, showDone]);
  const total = columns.reduce((count, column) => count + column.tasks.length, 0);
  const side = width >= COLUMNS_MIN_WIDTH;
  const current = columns.find((column) => column.id === page) ?? columns[0];
  const filtered = workspaceFilter !== ALL || filteredBackend !== ALL_BACKENDS;
  const names = useMemo(() => new Map(paired.map((profile) => [profile.id, profile.name])), [paired]);
  // Each backend's sync problems, named by backend while several show.
  const notices = backendIds.flatMap((backendId) => {
    const sync = syncs[backendId];
    const prefix = backendIds.length > 1 ? `${names.get(backendId) ?? ''}: ` : '';
    return [
      ...(sync && !sync.supported ? [<Notice key={`${backendId}:local`} description={`${prefix}${t('kanban.localOnly')}`} />] : []),
      ...(sync?.error ? [<Notice key={`${backendId}:error`} status="danger" description={`${prefix}${sync.error}`} />] : []),
    ];
  });

  const onOpen = useCallback((backendId: string, task: KanbanTask) => router.push({ pathname: '/kanban/task', params: { backendId, taskId: task.id } }), []);
  const onOpenTask = useCallback((backendId: string, taskId: string) => router.push({ pathname: '/kanban/task', params: { backendId, taskId } }), []);
  const onDelete = useCallback((backendId: string, task: KanbanTask) => setDeleting({ backendId, task }), []);
  // New tasks go to the filtered workspace, else the only backend shown, else the form offers every backend's workspaces.
  const formTarget = filteredWorkspace
    ? { backendId: filteredWorkspace.backendId, workspaceId: filteredWorkspace.id }
    : backendIds.length === 1 && backendIds[0] ? { backendId: backendIds[0] } : {};
  const create = (status?: KanbanTaskStatus) => openTaskForm({ ...formTarget, ...(status ? { status } : {}) });
  const addOn = (dueDate: string) => openTaskForm({ ...formTarget, dueDate });
  const clearFilters = () => {
    setFilter(ALL);
    setBackendFilter(ALL_BACKENDS);
  };
  const columnProps = { subtasks, workspaceNames, canShift: sort === 'manual', onOpen, onDelete };
  const shiftWeek = (weeks: number) => setWeek((start) => addDays(start, weeks * 7));
  const shiftMonth = (months: number) => setMonth(({ year, month: index }) => {
    const date = new Date(year, index + months, 1);
    return { year: date.getFullYear(), month: date.getMonth() };
  });
  const jumpTo = (day: Date) => {
    setMonth({ year: day.getFullYear(), month: day.getMonth() });
    setWeek(mondayOf(day));
    setPickedDay(isoDay(day));
  };
  const today = new Date();
  const showingToday = mode === 'week'
    ? isoDay(week) === isoDay(mondayOf(today))
    : month.year === today.getFullYear() && month.month === today.getMonth();

  const toolbar = (
    <View className="flex-row flex-wrap items-center gap-2">
      {paired.length > 1 ? (
        <PickerMenu
          icon="server-outline"
          title={t('kanban.backend')}
          value={filteredBackend}
          options={[{ id: ALL_BACKENDS, label: t('kanban.allBackends') }, ...paired.map((profile) => ({ id: profile.id, label: profile.name }))]}
          onChange={setBackendFilter}
          active={filteredBackend !== ALL_BACKENDS}
        />
      ) : null}
      <PickerMenu
        icon="funnel-outline"
        title={t('kanban.filter')}
        value={workspaceFilter}
        options={[{ id: ALL, label: t('kanban.allWorkspaces') }, ...workspaces.map((workspace) => ({ id: workspaceKey(workspace.backendId, workspace.id), label: workspace.name }))]}
        onChange={setFilter}
        active={workspaceFilter !== ALL}
      />
      {view === 'board' ? (
        <PickerMenu
          icon="swap-vertical-outline"
          title={t('kanban.sort')}
          value={sort}
          options={BOARD_SORTS.map((option) => ({ id: option.id, label: t(option.label) }))}
          onChange={setSort}
          active={sort !== 'manual'}
        />
      ) : null}
      <Menu>
        <MenuButton size="sm" variant="outline" accessibilityLabel={t('kanban.display')} startIcon={iconSource('options-outline')} endIcon={iconSource('chevron-down')}>{t('kanban.display')}</MenuButton>
        <MenuContent width={260}>
          <MenuCheckboxItem checked={showDone} onCheckedChange={setShowDone}>{t('kanban.showDone')}</MenuCheckboxItem>
          {/* Columns sit side by side only on a wide board. */}
          {view === 'board' && side ? <MenuCheckboxItem checked={fillColumns} onCheckedChange={setFillColumns}>{t('kanban.fillColumns')}</MenuCheckboxItem> : null}
        </MenuContent>
      </Menu>
      {filtered ? <Button size="sm" variant="ghost" onPress={clearFilters} startIcon={iconSource('close')}>{t('kanban.clearFilters')}</Button> : null}
      {view === 'board' ? <Text size="xs" className="ml-auto text-muted">{t('kanban.taskCount', { count: total })}</Text> : null}
    </View>
  );

  const sideColumns = columns.map((column) => (
    <View
      key={column.id}
      className={`gap-2 rounded-xl bg-surface/40 p-2 ${fillColumns ? 'flex-1' : ''}`}
      style={fillColumns ? undefined : { width: COLUMN_WIDTH }}
      accessibilityLabel={t('kanban.columnRegion', { status: t(STATUS_LABEL[column.id]) })}
    >
      <View className="flex-row items-center gap-2 px-1">
        <Text size="sm" className="font-semibold text-foreground">{t(STATUS_LABEL[column.id])}</Text>
        <Text size="xs" className="flex-1 tabular-nums text-muted">{column.tasks.length}</Text>
        <Button size="icon" variant="ghost" className="-my-1" accessibilityLabel={t('kanban.newTask')} onPress={() => create(column.id)} icon={iconSource('add')} />
      </View>
      <Column column={column} {...columnProps} />
    </View>
  ));

  return (
    <>
      <Stack.Screen
        options={{
          title: t('sidebar.kanban'),
          // The calendar scrolls its own content under its bars, so the header stays solid.
          headerTransparent: view === 'calendar' ? false : undefined,
          headerRight: () => (
            <View className="flex-row items-center">
              <Button
                size="icon"
                variant="ghost"
                accessibilityLabel={view === 'board' ? t('kanban.viewCalendar') : t('kanban.viewBoard')}
                onPress={() => setView((value) => (value === 'board' ? 'calendar' : 'board'))}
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
        <View className="flex-1 bg-background">
          <View className="gap-2 px-4 pt-3 pb-1">
            {toolbar}
            {notices}
            <View className="flex-row items-center gap-1">
              <Tabs value={mode} onValueChange={(value) => setMode(value === 'month' ? 'month' : 'week')} variant="segment">
                <TabsList>
                  <TabsTrigger value="week">{t('kanban.calendarWeek')}</TabsTrigger>
                  <TabsTrigger value="month">{t('kanban.calendarMonth')}</TabsTrigger>
                </TabsList>
              </Tabs>
              <View className="flex-1" />
              <Button
                size="icon"
                variant="ghost"
                accessibilityLabel={mode === 'week' ? t('kanban.previousWeek') : t('usage.previousMonth')}
                onPress={() => (mode === 'week' ? shiftWeek(-1) : shiftMonth(-1))}
                icon={iconSource('chevron-back')}
              />
              <Text size="sm" numberOfLines={1} className="shrink text-center font-medium tabular-nums text-foreground">
                {mode === 'week' ? `${shortDay(isoDay(week))} – ${shortDay(isoDay(addDays(week, 6)))}` : monthTitle(month.year, month.month, locale)}
              </Text>
              <Button
                size="icon"
                variant="ghost"
                accessibilityLabel={mode === 'week' ? t('kanban.nextWeek') : t('usage.nextMonth')}
                onPress={() => (mode === 'week' ? shiftWeek(1) : shiftMonth(1))}
                icon={iconSource('chevron-forward')}
              />
              <Button size="icon" variant="ghost" accessibilityLabel={t('kanban.calendarJump')} onPress={() => setJumping(true)} icon={iconSource('calendar-outline')} />
              {!showingToday ? <Button size="sm" variant="outline" onPress={() => jumpTo(new Date())}>{t('kanban.calendarToday')}</Button> : null}
            </View>
          </View>
          {mode === 'week' ? (
            <PlanAgenda
              tasks={calendarTasks}
              backendIds={backendIds}
              start={week}
              onOpenTask={onOpenTask}
              onOpenConversation={(owner, conversationId) => openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: owner, conversationId } })}
              onAdd={addOn}
            />
          ) : (
            <PlanMonth
              tasks={calendarTasks}
              year={month.year}
              month={month.month}
              selected={pickedDay}
              onSelect={setPickedDay}
              onOpenTask={onOpenTask}
              onAdd={addOn}
              bottomInset={insets.bottom}
            />
          )}
          <JumpDialog isOpen={jumping} onClose={() => setJumping(false)} onJump={jumpTo} />
        </View>
      ) : (
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background"
        contentContainerClassName="gap-3 p-4 pb-10"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {toolbar}
        {notices}

        {!workspaces.length ? (
          <View className="items-center gap-3 py-16">
            <Icon name="folder-open-outline" size={40} className="text-muted" />
            <Heading size="sm">{t('kanban.noWorkspaces')}</Heading>
            <Text size="sm" className="text-center text-muted">{t('kanban.noWorkspacesHint')}</Text>
          </View>
        ) : side ? (
          fillColumns ? (
            <View className="flex-row items-start gap-3">{sideColumns}</View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="items-start gap-3">{sideColumns}</ScrollView>
          )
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
      <DeleteTaskDialog backendId={deleting?.backendId ?? ''} task={deleting?.task ?? null} onClose={() => setDeleting(null)} />
    </>
  );
}
