import { memo, type ReactNode } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { badgeAt, conversationKey, type ConversationItem } from '../../session/conversations';
import type { SearchSnippet } from '../../session/conversationSearch';
import { conversationList } from '../../session';
import { useStore } from '../../session/store';
import { useSeenSequence, useWantTitles } from '../../session/useConversations';
import { useConversationTasks } from '../../session/useKanban';
import { useFeatureEnabled } from '../../session/preferences';
import { Icon } from '../icon';
import { Tag } from '../tag';
import { useThemeColors } from '../use-theme-colors';
import { ProviderIcon, STATUS_DOT_CLASS } from './sidebar-icons';
import { selectedConversation } from './selection';
import { Text } from '../text';

/** Left inset per tree level, in points. */
const INDENT = 20;

/**
 * Android draws the press with a native ripple, which shows on touch-down
 * without waiting for the JS thread; elsewhere the `active:` fill stands in
 * (iOS has no ripple).
 */
const NATIVE_RIPPLE = Platform.OS === 'android';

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
  const [surface] = useThemeColors(['surface']);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      android_ripple={NATIVE_RIPPLE ? { color: surface } : undefined}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, ...(expanded === undefined ? {} : { expanded }) }}
      className={selected ? 'min-h-11 flex-row items-center gap-2 overflow-hidden rounded-lg bg-surface pr-2' : NATIVE_RIPPLE ? 'min-h-11 flex-row items-center gap-2 overflow-hidden rounded-lg pr-2' : 'min-h-11 flex-row items-center gap-2 overflow-hidden rounded-lg pr-2 active:bg-surface web:hover:bg-surface/60'}
      style={{ paddingLeft: 8 + depth * INDENT }}
    >
      {children}
    </Pressable>
  );
}

/**
 * A search's excerpt of the message text that matched, the match brought
 * forward (the desktop sidebar's `SearchSnippet`). Unstyled runs are plain
 * strings, so only the match is a styled text of its own.
 */
function SnippetLine({ snippet }: { snippet: SearchSnippet }) {
  const end = snippet.start + snippet.length;
  return (
    <Text size="xs" numberOfLines={1} className="text-muted">
      {snippet.text.slice(0, snippet.start)}
      <Text size="xs" className="font-semibold text-foreground">{snippet.text.slice(snippet.start, end)}</Text>
      {snippet.text.slice(end)}
    </Text>
  );
}

/**
 * A conversation in the tree, as the desktop's sidebar draws it: the agent's
 * mark with a status dot, read-only and private markers, the title, pin,
 * schedule, its plan tasks' chip and a running chip; while searching, the
 * excerpt of its messages that matched under the title. It renders again
 * only when its own conversation, read position, task counts, pin,
 * selection or excerpt changes.
 */
export const ConversationRow = memo(function ConversationRow({ item, depth, pinned, snippet, onOpen, onActions }: {
  item: ConversationItem;
  depth: number;
  pinned: boolean;
  /** The search's excerpt of a message that matched (a content match). */
  snippet?: SearchSnippet;
  onOpen: (item: ConversationItem) => void;
  onActions: (item: ConversationItem) => void;
}) {
  const t = useT();
  const [foreground, muted] = useThemeColors(['foreground', 'muted']);
  const selected = useStore(selectedConversation, (key) => key === conversationKey(item.backendId, item.id));
  const badge = badgeAt(item, useSeenSequence(item.backendId, item.id));
  // A row on screen asks for its title (they are decrypted only once shown).
  useWantTitles(item.backendId, [item.id]);
  const locked = item.title === null;
  const title = locked ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation');
  // Waiting on an answer is still "working" for the dot and the workspace ring, but the chip says what it needs.
  const awaiting = item.status === 'waiting_permission';
  const statusLabel = awaiting ? t('home.waitPermission') : badge === 'working' ? t('sidebar.statusWorking') : badge === 'issue' ? t('sidebar.statusIssue') : badge === 'unread' ? t('sidebar.statusUnread') : '';
  const schedule = item.manifest.schedule;
  // The desktop sidebar's chip: "Planning" while a linked task is open, "Done" once all are.
  const tasks = useConversationTasks(item.backendId, item.id, useFeatureEnabled('kanban'));
  const tasksDone = tasks.count > 0 && tasks.pending === 0;
  const labelColor = useStore(conversationList.labelColors, (colors) => colors[conversationKey(item.backendId, item.id)]);
  const titleLine = (
    <View className={snippet ? 'min-w-0 flex-row items-center gap-1' : 'min-w-0 flex-1 flex-row items-center gap-1'}>
      {item.legacyPlaintext ? <Icon name="lock-closed-outline" size={12} className="text-muted" accessibilityLabel={t('history.readOnlyBadge')} /> : null}
      {item.ephemeral ? <Icon name="eye-off-outline" size={14} className="text-muted" accessibilityLabel={t('private.badge')} /> : null}
      <Text
        size="sm"
        numberOfLines={1}
        className={`shrink font-medium ${selected ? 'text-foreground' : 'text-muted'} ${locked ? 'italic' : ''}`}
      >
        {title}
      </Text>
      {pinned ? <Icon name="pin" size={12} className="text-muted" /> : null}
      {tasks.count ? <Tag tone={tasksDone ? 'default' : 'accent'}>{tasksDone ? t('sidebar.tasksDone') : t('sidebar.tasksPlanning')}</Tag> : null}
    </View>
  );
  return (
    <TreeRow
      depth={depth}
      selected={selected}
      onPress={() => onOpen(item)}
      onLongPress={() => onActions(item)}
      accessibilityLabel={[title, snippet?.text ?? '', statusLabel, pinned ? t('sidebar.pinned') : '', tasks.count ? t('sidebar.taskCount', { count: tasks.count }) : ''].filter(Boolean).join(', ')}
    >
      <View className="size-5 items-center justify-center">
        <ProviderIcon provider={item.provider} color={selected ? foreground : muted} />
        {badge ? (
          <View className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 ${selected ? 'border-border-strong' : 'border-background'} ${STATUS_DOT_CLASS[badge]}`} />
        ) : null}
      </View>
      {snippet ? (
        <View className="min-w-0 flex-1 py-1">
          {titleLine}
          <SnippetLine snippet={snippet} />
        </View>
      ) : titleLine}
      {/* The desktop's label dot. */}
      {labelColor ? <View accessibilityLabel={t('sidebar.labelColor')} className="size-2 rounded-full" style={{ backgroundColor: labelColor }} /> : null}
      {schedule ? (
        <Icon
          name="timer-outline"
          size={14}
          className={schedule.interrupted ? 'text-destructive' : 'text-foreground'}
          accessibilityLabel={schedule.interrupted ? t('schedule.tooltipInterrupted') : t('schedule.feature')}
        />
      ) : null}
      {awaiting ? <Tag tone="warning">{t('home.waitPermission')}</Tag> : badge === 'working' ? <Tag>{t('sidebar.running')}</Tag> : null}
    </TreeRow>
  );
});
