import { memo, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { useT } from '../../i18n';
import { NONE_WORKSPACE_ID, conversationKey, type ConversationItem } from '../../session/conversations';
import { sidebarTree } from '../../session/sidebar';
import { foldKey, folderStatuses, nodeWorkspaces, workspacePathMissing, type GroupNode, type TagNode, type TreeNode, type WorkspaceNode } from '../../session/sidebarTree';
import { useStore } from '../../session/store';
import { Icon } from '../icon';
import { useThemeColors } from '../use-theme-colors';
import { ConversationRow, TreeRow } from './conversation-row';
import { selectedConversation } from './selection';
import { STATUS_DOT_CLASS, WorkspaceGlyph, WorkspaceStatusRing } from './sidebar-icons';
import { Button } from '@todex/beui/beui/components/button';
import { Text } from '../text';
import type { WorkspaceMenuTarget } from './workspace-actions';

const PAGE = 5;

/** A backend as its workspaces' dot shows it in the merged list. */
export type TreeBackend = { name: string; color: string };

/**
 * What every branch of a tree (one backend's, or the merged list's) shares.
 * Keep it stable (memoized, with stable callbacks): branches and rows are
 * memoized, so a new context renders the whole tree again. Folds, read
 * positions and the selection are not in it; each branch and row reads its own.
 */
export type TreeContext = {
  /** Names and colours of the backends whose dots the tree shows. */
  backends: ReadonlyMap<string, TreeBackend>;
  /** A search shows every branch open. */
  searching: boolean;
  pins: ReadonlySet<string>;
  onOpen: (item: ConversationItem) => void;
  onActions: (item: ConversationItem) => void;
  onNew: (backendId: string, workspaceId: string) => void;
  /** A long press on a workspace or group opens its menu (`WorkspaceActionsSheet`). */
  onWorkspaceMenu: (target: WorkspaceMenuTarget) => void;
};

const holdsSelected = (nodes: WorkspaceNode[], selected: string | null) =>
  selected !== null && nodes.some((node) => node.conversations.some((item) => conversationKey(item.backendId, item.id) === selected));

function Count({ value }: { value: number }) {
  return <Text size="xs" className="min-w-4 text-center tabular-nums text-muted">{value}</Text>;
}

function Chevron({ open }: { open: boolean }) {
  return <Icon name="chevron-down" size={14} className="text-muted" style={open ? undefined : { transform: [{ rotate: '-90deg' }] }} />;
}

/**
 * A workspace row's `+`: a plain pressable with the ghost button's look. A
 * beUI Button carries three animated values and renders twice on mount; the
 * list has one per workspace.
 */
function AddButton({ label, onPress }: { label: string; onPress: () => void }) {
  const [surface] = useThemeColors(['surface']);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      android_ripple={Platform.OS === 'android' ? { color: surface, borderless: true, radius: 16 } : undefined}
      className={Platform.OS === 'android' ? 'size-7 items-center justify-center rounded-full' : 'size-7 items-center justify-center rounded-full active:bg-surface'}
    >
      <Icon name="add" size={16} className="text-foreground" />
    </Pressable>
  );
}

/** A workspace: its icon in the status ring, its name and count; it unfolds into its conversations, five at a time. */
const WorkspaceBranch = memo(function WorkspaceBranch({ node, depth, ctx }: { node: WorkspaceNode; depth: number; ctx: TreeContext }) {
  const t = useT();
  const [foreground, muted] = useThemeColors(['foreground', 'muted']);
  const [shown, setShown] = useState(PAGE);
  const { workspace, conversations, status } = node;
  const key = foldKey(workspace.backendId, workspace.id);
  const expanded = useStore(sidebarTree.state, (state) => state.expandedWorkspaces.includes(key));
  const pinned = useStore(sidebarTree.state, (state) => state.pinnedWorkspaces.includes(key));
  // The directory is gone on the backend: greyed out and no new conversation there, as on the desktop.
  const missing = workspacePathMissing(workspace);
  const open = ctx.searching || expanded;
  const name = node.label ?? (workspace.id === NONE_WORKSPACE_ID ? t('sidebar.noWorkspace') : workspace.name);
  const backend = node.showBackend ? ctx.backends.get(workspace.backendId) : undefined;
  const selected = useStore(selectedConversation, (key) => !open && holdsSelected([node], key));
  const iconColor = workspace.record?.iconColor ?? (selected ? foreground : muted);
  const statusLabel = status === 'working' ? t('sidebar.statusWorking') : status === 'issue' ? t('sidebar.statusIssue') : status === 'unread' ? t('sidebar.statusUnread') : '';
  return (
    <View>
      <TreeRow
        depth={depth}
        selected={selected}
        expanded={open}
        accessibilityLabel={[name, backend && node.label === null ? backend.name : '', pinned ? t('sidebar.pinned') : '', missing ? t('sidebar.workspaceMissingPath') : '', statusLabel].filter(Boolean).join(', ')}
        onPress={() => sidebarTree.toggleWorkspace(key)}
        onLongPress={workspace.id === NONE_WORKSPACE_ID ? undefined : () => ctx.onWorkspaceMenu({ kind: 'workspace', backendId: workspace.backendId, workspaceId: workspace.id })}
      >
        <View className="size-6 items-center justify-center">
          {status ? <WorkspaceStatusRing status={status} ringStyle={workspace.record?.ringStyle} /> : null}
          <WorkspaceGlyph icon={workspace.record?.icon} color={iconColor} size={14} />
        </View>
        <View className={`flex-1 flex-row items-center gap-1 ${missing ? 'opacity-50' : ''}`}>
          <Text size="sm" numberOfLines={1} className={`shrink font-medium ${selected ? 'text-foreground' : 'text-muted'}`}>
            {name}
          </Text>
          {pinned ? <Icon name="pin" size={12} className="text-muted" /> : null}
          {missing ? <Icon name="warning-outline" size={12} className="text-warning" /> : null}
        </View>
        {/* The desktop's backend dot, after the name. */}
        {backend ? <View className="size-2.5 rounded-full border border-border" style={{ backgroundColor: backend.color }} /> : null}
        {missing ? null : <AddButton label={t('sidebar.newConversationIn', { name })} onPress={() => ctx.onNew(workspace.backendId, workspace.id)} />}
        <Count value={conversations.length} />
        <Chevron open={open} />
      </TreeRow>
      {open ? (
        <>
          {conversations.slice(0, shown).map((item) => {
            const itemKey = conversationKey(item.backendId, item.id);
            return (
              <ConversationRow
                key={item.id}
                item={item}
                depth={depth + 1}
                pinned={ctx.pins.has(itemKey)}
                snippet={node.snippets?.get(item.id)}
                onOpen={ctx.onOpen}
                onActions={ctx.onActions}
              />
            );
          })}
          {conversations.length === 0 ? (
            <Text size="xs" className="py-2 text-muted" style={{ paddingLeft: 8 + (depth + 1) * 20 }}>
              {t('sidebar.noConversations')}
            </Text>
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
});

/** A group or tag section: folder or tag icon, name and size; folded, it shows up to three member statuses. */
const FolderBranch = memo(function FolderBranch({ node, depth, ctx }: { node: GroupNode | TagNode; depth: number; ctx: TreeContext }) {
  const t = useT();
  const members = nodeWorkspaces(node);
  const key = node.fold;
  const folded = useStore(sidebarTree.state, (state) => state.folded.includes(key));
  const open = ctx.searching || !folded;
  const name = node.kind === 'group' ? node.name || t('sidebar.newGroupName') : node.tag ?? t('sidebar.untagged');
  const statuses = open ? [] : folderStatuses(members);
  const selected = useStore(selectedConversation, (key) => !open && holdsSelected(members, key));
  const icon = node.kind === 'tag' ? 'pricetag-outline' : open ? 'folder-open-outline' : 'folder-outline';
  return (
    <View>
      <TreeRow
        depth={depth}
        expanded={open}
        accessibilityLabel={node.kind === 'group' ? t(open ? 'sidebar.collapseGroup' : 'sidebar.expandGroup', { name }) : name}
        onPress={() => sidebarTree.toggleFolded(key)}
        onLongPress={node.kind === 'group' && !node.builtIn ? () => ctx.onWorkspaceMenu({ kind: 'group', backendIds: node.backendIds, groupId: node.id }) : undefined}
      >
        <View className="size-6 items-center justify-center">
          <Icon name={icon} size={15} className={selected ? 'text-foreground' : 'text-muted'} />
        </View>
        <Text
          size="sm"
          numberOfLines={1}
          className={`flex-1 font-semibold ${selected || (node.kind === 'group' || node.tag !== null) ? 'text-foreground' : 'text-muted'}`}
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
      {open ? (node.kind === 'group' ? node.workspaces : node.entries).map((child) => <TreeBranch key={child.key} node={child} depth={depth + 1} ctx={ctx} />) : null}
    </View>
  );
});

/** A branch renders again only when its node (kept by `createSidebarTreeBuilder` while unchanged), depth or context changes. */
export const TreeBranch = memo(function TreeBranch({ node, depth, ctx }: { node: TreeNode; depth: number; ctx: TreeContext }) {
  return node.kind === 'workspace' ? <WorkspaceBranch node={node} depth={depth} ctx={ctx} /> : <FolderBranch node={node} depth={depth} ctx={ctx} />;
});
