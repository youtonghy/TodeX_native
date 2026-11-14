import { memo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { NONE_WORKSPACE_ID, conversationKey, type ConversationItem } from '../../session/conversations';
import { sidebarTree } from '../../session/sidebar';
import { folderStatuses, nodeWorkspaces, type GroupNode, type TagNode, type TreeNode, type WorkspaceNode } from '../../session/sidebarTree';
import { useStore } from '../../session/store';
import { Icon } from '../icon';
import { Button, ButtonText } from '../ui/button';
import { Text } from '../ui/text';
import { useThemeColors } from '../use-theme-colors';
import { ConversationRow, TreeRow } from './conversation-row';
import { STATUS_DOT_CLASS, WorkspaceGlyph, WorkspaceStatusRing } from './sidebar-icons';

const PAGE = 5;

/**
 * What every branch of one backend's tree shares. Keep it stable (memoized,
 * with stable callbacks): branches and rows are memoized, so a new context
 * renders the whole tree again. Folds and read positions are not in it; each
 * branch and row reads its own.
 */
export type TreeContext = {
  backendId: string;
  /** A search shows every branch open. */
  searching: boolean;
  pins: ReadonlySet<string>;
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
  return (
    <View className="rounded-md bg-background-tertiary-default px-1.5 py-0.5">
      <Text variant="caption-1" weight="medium" tone="secondary" className="min-w-3 text-center tabular-nums">{value}</Text>
    </View>
  );
}

function Chevron({ open }: { open: boolean }) {
  return <Icon name="chevron-down" size={14} className="text-foreground-icon-tertiary" style={open ? undefined : { transform: [{ rotate: '-90deg' }] }} />;
}

/** A workspace: its icon in the status ring, its name and count; it unfolds into its conversations, five at a time. */
const WorkspaceBranch = memo(function WorkspaceBranch({ node, depth, ctx }: { node: WorkspaceNode; depth: number; ctx: TreeContext }) {
  const t = useT();
  const [foreground, secondary] = useThemeColors(['text-primary', 'text-secondary']);
  const [shown, setShown] = useState(PAGE);
  const { workspace, conversations, status } = node;
  const key = foldKey(ctx.backendId, workspace.id);
  const expanded = useStore(sidebarTree.state, (state) => state.expandedWorkspaces.includes(key));
  const open = ctx.searching || expanded;
  const name = workspace.id === NONE_WORKSPACE_ID ? t('sidebar.noWorkspace') : workspace.name;
  const selected = !open && holdsSelected([node], ctx);
  const iconColor = workspace.record?.iconColor ?? (selected ? foreground : secondary);
  const statusLabel = status === 'working' ? t('sidebar.statusWorking') : status === 'issue' ? t('sidebar.statusIssue') : status === 'unread' ? t('sidebar.statusUnread') : '';
  return (
    <View>
      <TreeRow
        depth={depth}
        selected={selected}
        expanded={open}
        accessibilityLabel={[name, statusLabel].filter(Boolean).join(', ')}
        onPress={() => sidebarTree.toggleWorkspace(key)}
        actions={(
          <View className="flex-row items-center gap-1.5">
            <Button
              size="icon"
              variant="ghost"
              className="size-7 min-h-7 min-w-7"
              accessibilityLabel={t('sidebar.newConversationIn', { name })}
              onPress={() => ctx.onNew(workspace.id)}
            >
              <Icon name="add" size={16} className="text-text-secondary" />
            </Button>
            <Count value={conversations.length} />
            <Pressable
              onPress={() => sidebarTree.toggleWorkspace(key)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={[name, statusLabel].filter(Boolean).join(', ')}
              className="items-center justify-center"
            >
              <Chevron open={open} />
            </Pressable>
          </View>
        )}
      >
        <View className="size-6 items-center justify-center">
          {status ? <WorkspaceStatusRing status={status} ringStyle={workspace.record?.ringStyle} /> : null}
          <WorkspaceGlyph icon={workspace.record?.icon} color={iconColor} size={14} />
        </View>
        <Text variant="body-2" weight="medium" numberOfLines={1} className={`flex-1 ${selected ? 'text-text-primary' : 'text-text-secondary'}`}>
          {name}
        </Text>
      </TreeRow>
      {open ? (
        <View className="mt-0.5 ml-[19px] gap-0.5 border-l border-separator-border pl-1.5">
          {conversations.slice(0, shown).map((item) => {
            const itemKey = conversationKey(item.backendId, item.id);
            return (
              <ConversationRow
                key={item.id}
                item={item}
                depth={0}
                pinned={ctx.pins.has(itemKey)}
                selected={ctx.selected === itemKey}
                onOpen={ctx.onOpen}
                onActions={ctx.onActions}
              />
            );
          })}
          {conversations.length === 0 ? (
            <Text variant="caption-1" tone="tertiary" className="px-2 py-1.5">
              {t('sidebar.noConversations')}
            </Text>
          ) : null}
          {conversations.length > PAGE ? (
            <View className="flex-row justify-between px-1">
              {conversations.length > shown ? (
                <Button size="sm" variant="ghost" onPress={() => setShown((count) => count + PAGE)}><ButtonText>{t('sidebar.showMore')}</ButtonText></Button>
              ) : <View />}
              {shown > PAGE ? <Button size="sm" variant="ghost" onPress={() => setShown(PAGE)}><ButtonText>{t('sidebar.collapse')}</ButtonText></Button> : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
});

/** A group or tag section: folder or tag icon, name and size; folded, it shows up to three member statuses. */
const FolderBranch = memo(function FolderBranch({ node, depth, ctx }: { node: GroupNode | TagNode; depth: number; ctx: TreeContext }) {
  const t = useT();
  const members = nodeWorkspaces(node);
  const key = foldKey(ctx.backendId, node.kind === 'group' ? node.id : node.key);
  const folded = useStore(sidebarTree.state, (state) => state.folded.includes(key));
  const open = ctx.searching || !folded;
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
          <Icon name={icon} size={15} className={selected ? 'text-text-primary' : 'text-text-secondary'} />
        </View>
        <Text
          variant="body-2"
          weight="semibold"
          numberOfLines={1}
          className={`flex-1 ${selected || (node.kind === 'group' || node.tag !== null) ? 'text-text-primary' : 'text-text-secondary'}`}
        >
          {name}
        </Text>
        {statuses.length ? (
          <View className="flex-row gap-1">
            {statuses.map((status, index) => <View key={index} className={`size-1.5 rounded-full ${STATUS_DOT_CLASS[status]}`} />)}
          </View>
        ) : null}
        <Count value={members.length} />
        <Chevron open={open} />
      </TreeRow>
      {open ? (
        <View className="mt-0.5 ml-[19px] gap-0.5 border-l border-separator-border pl-1.5">
          {(node.kind === 'group' ? node.workspaces : node.entries).map((child) => <TreeBranch key={child.key} node={child} depth={0} ctx={ctx} />)}
        </View>
      ) : null}
    </View>
  );
});

/** A branch renders again only when its node (kept by `createSidebarTreeBuilder` while unchanged), depth or context changes. */
export const TreeBranch = memo(function TreeBranch({ node, depth, ctx }: { node: TreeNode; depth: number; ctx: TreeContext }) {
  return node.kind === 'workspace' ? <WorkspaceBranch node={node} depth={depth} ctx={ctx} /> : <FolderBranch node={node} depth={depth} ctx={ctx} />;
});
