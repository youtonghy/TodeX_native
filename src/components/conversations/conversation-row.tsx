import { ListGroup, Spinner } from 'heroui-native';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { conversationBadge, type ConversationItem } from '../../session/conversations';
import { relativeTime } from '../format';
import { Icon } from '../icon';

export function ConversationRow({ item, pinned, selected = false, seen, onPress, onLongPress }: {
  item: ConversationItem;
  pinned: boolean;
  selected?: boolean;
  seen: Record<string, number>;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const t = useT();
  const badge = conversationBadge(item, seen);
  const locked = item.title === null;
  return (
    <ListGroup.Item
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityHint={badge ?? undefined}
      accessibilityState={{ selected }}
      className={selected ? 'bg-accent-soft' : undefined}
    >
      <ListGroup.ItemPrefix>
        <View className="size-4 items-center justify-center">
          {badge === 'working' ? <Spinner size="sm" /> : badge ? (
            <View className={badge === 'issue' ? 'size-2 rounded-full bg-danger' : 'size-2 rounded-full bg-accent'} />
          ) : null}
        </View>
      </ListGroup.ItemPrefix>
      <ListGroup.ItemContent>
        <ListGroup.ItemTitle numberOfLines={1} className={locked ? 'italic text-muted' : undefined}>
          {locked ? t('conversations.lockedTitle') : item.title || t('chat.untitledConversation')}
        </ListGroup.ItemTitle>
        <ListGroup.ItemDescription numberOfLines={1}>
          {[item.provider, relativeTime(item.updatedAt || item.createdAt)].filter(Boolean).join(' · ')}
        </ListGroup.ItemDescription>
      </ListGroup.ItemContent>
      {pinned ? <Icon name="pin" size={14} className="text-muted" accessibilityLabel={t('sidebar.pinned')} /> : null}
    </ListGroup.Item>
  );
}
