import { Chip, PressableFeedback, Typography, useThemeColor } from 'heroui-native';
import { memo, type ReactNode } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { badgeAt, type ConversationItem } from '../../session/conversations';
import { useSeenSequence } from '../../session/useConversations';
import { Icon } from '../icon';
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
    <PressableFeedback
      animation={false}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected, ...(expanded === undefined ? {} : { expanded }) }}
      className={selected ? 'min-h-11 flex-row items-center gap-2 overflow-hidden rounded-lg bg-default pr-2' : 'min-h-11 flex-row items-center gap-2 overflow-hidden rounded-lg pr-2'}
      style={{ paddingLeft: 8 + depth * INDENT }}
    >
      <PressableFeedback.Highlight />
      {children}
    </PressableFeedback>
  );
}

/**
 * A conversation in the tree, as the desktop's sidebar draws it: the agent's
 * mark with a status dot, read-only and private markers, the title, pin,
 * schedule and a running chip. It renders again only when its own
 * conversation, read position, pin or selection changes.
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
  const [foreground, muted] = useThemeColor(['foreground', 'muted']);
  const badge = badgeAt(item, useSeenSequence(item.backendId, item.id));
  const locked = item.title === null;
  const title = locked ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation');
  const statusLabel = badge === 'working' ? t('sidebar.statusWorking') : badge === 'issue' ? t('sidebar.statusIssue') : badge === 'unread' ? t('sidebar.statusUnread') : '';
  const schedule = item.manifest.schedule;
  return (
    <TreeRow
      depth={depth}
      selected={selected}
      onPress={() => onOpen(item)}
      onLongPress={() => onActions(item)}
      accessibilityLabel={[title, statusLabel, pinned ? t('sidebar.pinned') : ''].filter(Boolean).join(', ')}
    >
      <View className="size-5 items-center justify-center">
        <ProviderIcon provider={item.provider} color={selected ? foreground : muted} />
        {badge ? (
          <View className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 ${selected ? 'border-default' : 'border-background'} ${STATUS_DOT_CLASS[badge]}`} />
        ) : null}
      </View>
      <View className="min-w-0 flex-1 flex-row items-center gap-1">
        {item.legacyPlaintext ? <Icon name="lock-closed-outline" size={12} className="text-muted" accessibilityLabel={t('history.readOnlyBadge')} /> : null}
        {item.ephemeral ? <Icon name="eye-off-outline" size={14} className="text-muted" accessibilityLabel={t('private.badge')} /> : null}
        <Typography.Paragraph
          type="body-sm"
          weight="medium"
          numberOfLines={1}
          color={selected ? 'default' : 'muted'}
          className={locked ? 'shrink italic' : 'shrink'}
        >
          {title}
        </Typography.Paragraph>
        {pinned ? <Icon name="pin" size={12} className="text-muted" /> : null}
      </View>
      {schedule ? (
        <Icon
          name="timer-outline"
          size={14}
          className={schedule.interrupted ? 'text-danger' : 'text-accent'}
          accessibilityLabel={schedule.interrupted ? t('schedule.tooltipInterrupted') : t('schedule.create')}
        />
      ) : null}
      {badge === 'working' ? (
        // The chip's own style aligns it to the top (`align-self: flex-start`), which a class does not override on web.
        <Chip size="sm" variant="soft" color="default" animation="disable-all" style={{ alignSelf: 'center' }}>
          <Chip.Label>{t('sidebar.running')}</Chip.Label>
        </Chip>
      ) : null}
    </TreeRow>
  );
});
