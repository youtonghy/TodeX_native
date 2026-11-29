import { memo, useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { SwipeableList, type SwipeableListItem } from '@todex/beui/beui/components/swipeable-list';
import { useReducedMotionPreference } from '@todex/beui/beui/hooks/use-reduced-motion';
import { describeTask, TaskRow, type AgentInboxCopy, type AgentTask } from '@todex/beui/premium/screens/agent-inbox';
import { Text } from '../text';
import { useT } from '../../i18n';
import { HOME_COMPACT_ROWS } from '../../session/homeLayout';

/** The inbox's flat, hairline-divided rows, on the card's surface. */
const LIST_CLASSES = { item: 'rounded-none', surface: 'min-h-0 rounded-none border-0 border-b border-border !bg-surface px-0 py-0' };

/**
 * One group of the home page's conversations (running, waiting for the
 * user, finished today) in beUI Pro's agent inbox rows: the agent's mark in
 * its status ring, the title and status line. A row opens its conversation;
 * none swipes, since a manifest does not name its running turn and
 * first-party clients must name the turn they cancel. A compact card shows
 * its first rows and a button for the rest; rows do not open while the page
 * is being customized.
 */
export const TaskListCard = memo(function TaskListCard({ tasks, copy, empty, compact, editing, onOpen }: {
  tasks: readonly AgentTask[];
  copy: AgentInboxCopy;
  empty: string;
  compact: boolean;
  editing: boolean;
  onOpen: (task: AgentTask) => void;
}) {
  const t = useT();
  const reduce = useReducedMotionPreference();
  const [expanded, setExpanded] = useState(false);
  const limit = compact && !expanded ? HOME_COMPACT_ROWS : tasks.length;
  const items = useMemo(() => tasks.slice(0, limit).map((task): SwipeableListItem => ({
    id: task.id,
    title: task.title,
    description: describeTask(task, copy),
    meta: task.updated,
    disabled: editing,
    rightActions: [],
    content: <TaskRow task={task} copy={copy} reduce={reduce} onReview={editing ? undefined : () => onOpen(task)} />,
  })), [tasks, limit, copy, reduce, editing, onOpen]);
  const press = useCallback((item: SwipeableListItem) => {
    const task = tasks.find((entry) => entry.id === item.id);
    if (task) onOpen(task);
  }, [tasks, onOpen]);

  if (!tasks.length) return <Text size="sm" className="px-5 pb-4 text-muted">{empty}</Text>;
  return (
    <View>
      {/* Pulled up a point so the card's edge hides the last row's hairline. */}
      <View style={{ marginBottom: -1 }}>
        <SwipeableList items={items} onItemPress={editing ? undefined : press} disableAnimation={reduce} gap={0} classNames={LIST_CLASSES} />
      </View>
      {tasks.length > limit ? (
        <View className="items-start px-3 py-1.5">
          <Button size="sm" variant="ghost" onPress={() => setExpanded(true)}>{t('home.showAll', { count: tasks.length })}</Button>
        </View>
      ) : null}
    </View>
  );
});
