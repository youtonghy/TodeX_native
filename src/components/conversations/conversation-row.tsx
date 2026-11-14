import { memo, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { badgeAt, type ConversationItem } from '../../session/conversations';
import { useSeenSequence } from '../../session/useConversations';
import { useConversationTasks } from '../../session/useKanban';
import { Icon } from '../icon';
import { Tag } from '../tag';
import { Text } from '../ui/text';
import { useThemeColors } from '../use-theme-colors';
import { ProviderIcon, STATUS_DOT_CLASS } from './sidebar-icons';

/** Left inset per tree level, in points. */
const INDENT = 20;

/** One row of the sidebar tree (the desktop's TreeView rows): a press fill, the selected fill, an indent per level. */
export function TreeRow({ depth, selected = false, onPress, onLongPress, accessibilityLabel, expanded, children }: {
  depth: number;
  selected?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
  /** Set on rows that fold. */
  expanded?: boolean;
  children: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, ...(expanded === undefined ? {} : { expanded }) }}
      className={selected ? 'min-h-11 flex-row items-center gap-2 overflow-hidden rounded-lg bg-accent pr-2' : 'min-h-11 flex-row items-center gap-2 overflow-hidden rounded-lg pr-2 active:bg-accent web:hover:bg-accent/70'}
      style={{ paddingLeft: 8 + depth * INDENT }}
    >
      {children}
    </Pressable>
  );
}

/**
 * A conversation in the tree, as the desktop's sidebar draws it: the agent's
 * mark with a status dot, read-only and private markers, the title, pin,
 * schedule, its plan tasks' chip and a running chip. It renders again only
 * when its own conversation, read position, task counts, pin or selection
 * changes.
 */
export const ConversationRow = memo(function ConversationRow({ item, depth, pinned, selected = false, onOpen, onActions }: {
  item: ConversationItem;
  depth: number;
  pinned: boolean;
  selected?: boolean;
  onOpen: (item: ConversationItem) => void;
  onActions: (item: ConversationItem) => void;
}) {
  const t = useT();
  const [foreground, secondary] = useThemeColors(['text-primary', 'text-secondary']);
  const badge = badgeAt(item, useSeenSequence(item.backendId, item.id));
  const locked = item.title === null;
  const title = locked ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation');
  // Waiting on an answer is still "working" for the dot and the workspace ring, but the chip says what it needs.
  const awaiting = item.status === 'waiting_permission';
  const statusLabel = awaiting ? t('home.waitPermission') : badge === 'working' ? t('sidebar.statusWorking') : badge === 'issue' ? t('sidebar.statusIssue') : badge === 'unread' ? t('sidebar.statusUnread') : '';
  const schedule = item.manifest.schedule;
  // The desktop sidebar's chip: "Planning" while a linked task is open, "Done" once all are.
  const tasks = useConversationTasks(item.backendId, item.id);
  const tasksDone = tasks.count > 0 && tasks.pending === 0;
  return (
    <TreeRow
      depth={depth}
      selected={selected}
      onPress={() => onOpen(item)}
      onLongPress={() => onActions(item)}
      accessibilityLabel={[title, statusLabel, pinned ? t('sidebar.pinned') : '', tasks.count ? t('sidebar.taskCount', { count: tasks.count }) : ''].filter(Boolean).join(', ')}
    >
      <View className="size-5 items-center justify-center">
        <ProviderIcon provider={item.provider} color={selected ? foreground : secondary} />
        {badge ? (
          <View className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 ${selected ? 'border-accent' : 'border-background-secondary-default'} ${STATUS_DOT_CLASS[badge]}`} />
        ) : null}
      </View>
      <View className="min-w-0 flex-1 flex-row items-center gap-1">
        {item.legacyPlaintext ? <Icon name="lock-closed-outline" size={12} className="text-text-tertiary" accessibilityLabel={t('history.readOnlyBadge')} /> : null}
        {item.ephemeral ? <Icon name="eye-off-outline" size={14} className="text-text-tertiary" accessibilityLabel={t('private.badge')} /> : null}
        <Text
          variant="body-2"
          weight="medium"
          numberOfLines={1}
          className={`shrink ${selected ? 'text-text-primary' : 'text-text-secondary'} ${locked ? 'italic' : ''}`}
        >
          {title}
        </Text>
        {pinned ? <Icon name="pin" size={12} className="text-text-tertiary" /> : null}
        {tasks.count ? <Tag tone={tasksDone ? 'default' : 'accent'}>{tasksDone ? t('sidebar.tasksDone') : t('sidebar.tasksPlanning')}</Tag> : null}
      </View>
      {schedule ? (
        <Icon
          name="timer-outline"
          size={14}
          className={schedule.interrupted ? 'text-destructive' : 'text-foreground'}
          accessibilityLabel={schedule.interrupted ? t('schedule.tooltipInterrupted') : t('schedule.create')}
        />
      ) : null}
      {awaiting ? <Tag tone="warning">{t('home.waitPermission')}</Tag> : badge === 'working' ? <Tag>{t('sidebar.running')}</Tag> : null}
    </TreeRow>
  );
});
