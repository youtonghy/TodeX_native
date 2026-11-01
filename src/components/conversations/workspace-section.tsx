import { Button, ListGroup, Separator, Typography } from 'heroui-native';
import { Fragment, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { NONE_WORKSPACE_ID, conversationKey, type ConversationItem, type WorkspaceItem } from '../../session/conversations';
import { ConversationRow } from './conversation-row';

const PAGE = 5;

/** One workspace and its conversations, five at a time (the desktop's unified sidebar). */
export function WorkspaceSection({ workspace, conversations, pins, seen, selected = null, onOpen, onLongPress }: {
  workspace: WorkspaceItem;
  conversations: ConversationItem[];
  pins: ReadonlySet<string>;
  seen: Record<string, number>;
  /** The `conversationKey` open beside the sidebar, highlighted. */
  selected?: string | null;
  onOpen: (item: ConversationItem) => void;
  onLongPress?: (item: ConversationItem) => void;
}) {
  const t = useT();
  const [shown, setShown] = useState(PAGE);
  const visible = conversations.slice(0, shown);
  return (
    <View className="gap-2">
      <Typography.Paragraph type="body-sm" weight="medium" color="muted" className="ml-2">
        {workspace.id === NONE_WORKSPACE_ID ? t('sidebar.noWorkspace') : workspace.name}
      </Typography.Paragraph>
      <ListGroup>
        {visible.map((item, index) => (
          <Fragment key={item.id}>
            {index > 0 ? <Separator className="mx-4" /> : null}
            <ConversationRow
              item={item}
              pinned={pins.has(conversationKey(item.backendId, item.id))}
              selected={selected === conversationKey(item.backendId, item.id)}
              seen={seen}
              onPress={() => onOpen(item)}
              onLongPress={onLongPress ? () => onLongPress(item) : undefined}
            />
          </Fragment>
        ))}
      </ListGroup>
      {conversations.length > shown ? (
        <Button size="sm" variant="ghost" className="self-start" onPress={() => setShown((count) => count + PAGE)}>
          {t('sidebar.showMore')}
        </Button>
      ) : null}
    </View>
  );
}
