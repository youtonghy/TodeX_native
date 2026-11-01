import { Button, Typography, useThemeColor } from 'heroui-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { NONE_WORKSPACE_ID, conversationKey, type ConversationItem } from '../../session/conversations';
import { sidebarTree, type SidebarTreeState } from '../../session/sidebar';
import { folderStatuses, nodeWorkspaces, type GroupNode, type TagNode, type TreeNode, type WorkspaceNode } from '../../session/sidebarTree';
import { Icon } from '../icon';
import { ConversationRow, TreeRow } from './conversation-row';
import { STATUS_DOT_CLASS, WorkspaceGlyph, WorkspaceStatusRing } from './sidebar-icons';

const PAGE = 5;

export type TreeContext = {
  backendId: string;
  folds: SidebarTreeState;
  /** A search shows every branch open. */
  searching: boolean;
  pins: ReadonlySet<string>;
  seen: Record<string, number>;
  /** The `conversationKey` open in the detail pane, highlighted. */
  selected: string | null;
  onOpen: (item: ConversationItem) => void;
  onActions: (item: ConversationItem) => void;
  onNew: (workspaceId: string) => void;
};

/** Fold-state key of a group, tag section or workspace on this backend. */
export const foldKey = (backendId: string, id: string) => `${backendId}:${id}`;

const holdsSelected = (nodes: WorkspaceNode[], ctx: TreeContext) =>
  ctx.selected !== null && nodes.some((node) => node.conversations.some((item) => conversationKey(item.backendId, item.id) === ctx.selected));

function Count({ value }: { value: number }) {
  return <Typography.Paragraph type="body-xs" color="muted" className="min-w-4 text-center tabular-nums">{value}</Typography.Paragraph>;
}

function Chevron({ open }: { open: boolean }) {
  return <Icon name="chevron-down" size={14} className="text-muted" style={open ? undefined : { transform: [{ rotate: '-90deg' }] }} />;
}

/** A workspace: its icon in the status ring, its name and count; it unfolds into its conversations, five at a time. */
function WorkspaceBranch({ node, depth, ctx }: { node: WorkspaceNode; depth: number; ctx: TreeContext }) {
  const t = useT();
  const [foreground, muted] = useThemeColor(['foreground', 'muted']);
  const [shown, setShown] = useState(PAGE);
  const { workspace, conversations, status } = node;
  const open = ctx.searching || !ctx.folds.foldedWorkspaces.includes(foldKey(ctx.backendId, workspace.id));
  const name = workspace.id === NONE_WORKSPACE_ID ? t('sidebar.noWorkspace') : workspace.name;
  const selected = !open && holdsSelected([node], ctx);
  const iconColor = workspace.record?.iconColor ?? (selected ? foreground : muted);
  const statusLabel = status === 'working' ? t('sidebar.statusWorking') : status === 'issue' ? t('sidebar.statusIssue') : status === 'unread' ? t('sidebar.statusUnread') : '';
  return (
    <View>
      <TreeRow
        depth={depth}
        selected={selected}
        expanded={open}
        accessibilityLabel={[name, statusLabel].filter(Boolean).join(', ')}
        onPress={() => sidebarTree.toggleWorkspace(foldKey(ctx.backendId, workspace.id))}
      >
        <View className="size-6 items-center justify-center">
          {status ? <WorkspaceStatusRing status={status} ringStyle={workspace.record?.ringStyle} /> : null}
          <WorkspaceGlyph icon={workspace.record?.icon} color={iconColor} size={14} />
        </View>
        <Typography.Paragraph type="body-sm" weight="medium" numberOfLines={1} color={selected ? 'default' : 'muted'} className="flex-1">
          {name}
        </Typography.Paragraph>
        <Button
          size="sm"
          variant="ghost"
          isIconOnly
          className="size-7"
          accessibilityLabel={t('sidebar.newConversationIn', { name })}
          onPress={() => ctx.onNew(workspace.id)}
        >
          <Icon name="add" size={16} className="text-muted" />
        </Button>
        <Count value={conversations.length} />
        <Chevron open={open} />
      </TreeRow>
      {open ? (
        <>
          {conversations.slice(0, shown).map((item) => {
            const key = conversationKey(item.backendId, item.id);
            return (
              <ConversationRow
                key={item.id}
                item={item}
                depth={depth + 1}
                pinned={ctx.pins.has(key)}
                selected={ctx.selected === key}
                seen={ctx.seen}
                onPress={() => ctx.onOpen(item)}
                onLongPress={() => ctx.onActions(item)}
              />
            );
          })}
          {conversations.length === 0 ? (
            <Typography.Paragraph type="body-xs" color="muted" className="py-2" style={{ paddingLeft: 8 + (depth + 1) * 20 }}>
              {t('sidebar.noConversations')}
            </Typography.Paragraph>
          ) : null}
          {conversations.length > PAGE ? (
            <View className="flex-row justify-between" style={{ paddingLeft: (depth + 1) * 20 }}>
              {conversations.length > shown ? (
                <Button size="sm" variant="ghost" onPress={() => setShown((count) => count + PAGE)}>{t('sidebar.showMore')}</Button>
              ) : <View />}
              {shown > PAGE ? <Button size="sm" variant="ghost" onPress={() => setShown(PAGE)}>{t('sidebar.collapse')}</Button> : null}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  );
}

/** A group or tag section: folder or tag icon, name and size; folded, it shows up to three member statuses. */
function FolderBranch({ node, depth, ctx }: { node: GroupNode | TagNode; depth: number; ctx: TreeContext }) {
  const t = useT();
  const members = nodeWorkspaces(node);
  const key = foldKey(ctx.backendId, node.kind === 'group' ? node.id : node.key);
  const open = ctx.searching || !ctx.folds.folded.includes(key);
  const name = node.kind === 'group' ? node.name || t('sidebar.newGroupName') : node.tag ?? t('sidebar.untagged');
  const statuses = open ? [] : folderStatuses(members);
  const selected = !open && holdsSelected(members, ctx);
  const icon = node.kind === 'tag' ? 'pricetag-outline' : open ? 'folder-open-outline' : 'folder-outline';
  return (
    <View>
      <TreeRow
        depth={depth}
        expanded={open}
        accessibilityLabel={node.kind === 'group' ? t(open ? 'sidebar.collapseGroup' : 'sidebar.expandGroup', { name }) : name}
        onPress={() => sidebarTree.toggleFolded(key)}
      >
        <View className="size-6 items-center justify-center">
          <Icon name={icon} size={15} className={selected ? 'text-foreground' : 'text-muted'} />
        </View>
        <Typography.Paragraph
          type="body-sm"
          weight="semibold"
          numberOfLines={1}
          color={selected || (node.kind === 'group' || node.tag !== null) ? 'default' : 'muted'}
          className="flex-1"
        >
          {name}
        </Typography.Paragraph>
        {statuses.length ? (
          <View className="flex-row gap-1">
            {statuses.map((status, index) => <View key={index} className={`size-1.5 rounded-full ${STATUS_DOT_CLASS[status]}`} />)}
          </View>
        ) : null}
        <Count value={members.length} />
        <Chevron open={open} />
      </TreeRow>
      {open ? (node.kind === 'group' ? node.workspaces : node.entries).map((child) => <TreeBranch key={child.key} node={child} depth={depth + 1} ctx={ctx} />) : null}
    </View>
  );
}

export function TreeBranch({ node, depth, ctx }: { node: TreeNode; depth: number; ctx: TreeContext }) {
  return node.kind === 'workspace' ? <WorkspaceBranch node={node} depth={depth} ctx={ctx} /> : <FolderBranch node={node} depth={depth} ctx={ctx} />;
}
