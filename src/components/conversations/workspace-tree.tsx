import { memo, useMemo, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, View } from 'react-native';
import type { AgentCallSession, AgentCallStatus } from '@todex/protocol/agentCalling';
import { providerDisplayName, type ConversationManifest } from '@todex/protocol/v2';
import { useT, type MessageKey } from '../../i18n';
import { conversationActions, conversationList, liveTranscripts } from '../../session';
import { openChatSessions } from '../../session/chat';
import { NONE_WORKSPACE_ID, conversationKey, type ConversationItem } from '../../session/conversations';
import { SIDEBAR_AGENT_CALL_LIMIT, agentCallChildrenByParent, nestSideChats, sidebarAgentCalls, visibleSideChats, type SidebarAgentCall } from '../../session/sidebarNested';
import { sidebarTree } from '../../session/sidebar';
import { foldKey, folderStatuses, nodeWorkspaces, workspacePathMissing, type GroupNode, type TagNode, type TreeNode, type WorkspaceNode } from '../../session/sidebarTree';
import { useStore } from '../../session/store';
import { Icon } from '../icon';
import { useOpenDetail } from '../layout/use-open-detail';
import { Tag } from '../tag';
import { useThemeColors } from '../use-theme-colors';
import { ConversationRow, TreeRow } from './conversation-row';
import { selectedConversation } from './selection';
import { ProviderIcon, STATUS_DOT_CLASS, WorkspaceGlyph, WorkspaceStatusRing } from './sidebar-icons';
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

const holdsSelected = (nodes: WorkspaceNode[], selected: string | null) => {
  if (selected === null) return false;
  const colon = selected.indexOf(':');
  const childParent = colon > 0
    ? conversationList.find(selected.slice(0, colon), selected.slice(colon + 1))?.manifest.parentConversationId
    : undefined;
  const targetKey = childParent ? conversationKey(selected.slice(0, colon), childParent) : selected;
  return nodes.some((node) => node.conversations.some((item) => {
    const key = conversationKey(item.backendId, item.id);
    return key === selected || key === targetKey;
  }));
};

const CALL_STATUS_LABEL: Record<AgentCallStatus, MessageKey> = {
  running: 'agentCalls.statusRunning',
  waiting_permission: 'agentCalls.statusWaitingPermission',
  completed: 'agentCalls.statusCompleted',
  failed: 'agentCalls.statusFailed',
  cancelled: 'agentCalls.statusCancelled',
  interrupted: 'agentCalls.statusInterrupted',
};

const CALL_DOT: Partial<Record<AgentCallStatus, string>> = {
  running: STATUS_DOT_CLASS.working,
  waiting_permission: STATUS_DOT_CLASS.issue,
  failed: STATUS_DOT_CLASS.issue,
  interrupted: STATUS_DOT_CLASS.issue,
};

const NOOP_SUBSCRIBE = () => () => {};
const EMPTY_CALLS = (): readonly AgentCallSession[] | undefined => undefined;

function useLiveAgentCalls(backendId: string, conversationId: string): readonly AgentCallSession[] | undefined {
  const session = useStore(openChatSessions, (sessions) =>
    sessions.find((entry) => entry.backendId === backendId && entry.state.get().conversationId === conversationId));
  return useSyncExternalStore(
    session ? session.state.subscribe : NOOP_SUBSCRIBE,
    session ? () => session.state.get().runtime?.agentCalls : EMPTY_CALLS,
    session ? () => session.state.get().runtime?.agentCalls : EMPTY_CALLS,
  );
}

const NestedAgentCallRow = memo(function NestedAgentCallRow({
  backendId,
  parentId,
  call,
  depth,
}: {
  backendId: string;
  parentId: string;
  call: SidebarAgentCall;
  depth: number;
}) {
  const t = useT();
  const openDetail = useOpenDetail();
  const [foreground, muted] = useThemeColors(['foreground', 'muted']);
  const selected = useStore(selectedConversation, (key) => key === conversationKey(backendId, call.childConversationId));
  const name = call.presetName || (call.agent ? providerDisplayName(call.agent) : t('sidebar.agentCallUnknown'));
  const statusText = t(CALL_STATUS_LABEL[call.status]);
  const dot = CALL_DOT[call.status];
  return (
    <TreeRow
      depth={depth}
      selected={selected}
      accessibilityLabel={t('sidebar.agentCallRow', { name, status: statusText })}
      onPress={() => {
        void conversationActions.addChild(backendId, call.childConversationId, parentId).catch(() => undefined);
        openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: call.childConversationId } });
      }}
    >
      <View className="size-5 items-center justify-center">
        <ProviderIcon provider={call.agent} color={selected ? foreground : muted} size={14} />
        {dot ? <View className={`absolute -bottom-0.5 -right-0.5 size-2 rounded-full border-2 ${selected ? 'border-border-strong' : 'border-background'} ${dot}`} /> : null}
      </View>
      <Text size="xs" numberOfLines={1} className={`flex-1 font-medium ${selected ? 'text-foreground' : 'text-muted'}`}>
        {name}
      </Text>
      {call.active ? (
        <Tag tone={call.status === 'waiting_permission' ? 'warning' : 'default'}>{call.status === 'waiting_permission' ? t('home.waitPermission') : t('sidebar.running')}</Tag>
      ) : call.status === 'failed' || call.status === 'interrupted' ? (
        <Tag tone="danger">{statusText}</Tag>
      ) : null}
    </TreeRow>
  );
});

const EMPTY_MANIFESTS: ConversationManifest[] = [];
const EMPTY_SIDE_CHATS: ConversationItem[] = [];

const ConversationBranch = memo(function ConversationBranch({
  item,
  depth,
  ctx,
  sideChats,
  childManifests,
}: {
  item: ConversationItem;
  depth: number;
  ctx: TreeContext;
  sideChats: readonly ConversationItem[];
  childManifests: readonly ConversationManifest[];
}) {
  const t = useT();
  const [expandedCalls, setExpandedCalls] = useState(false);
  const [expandedSides, setExpandedSides] = useState(false);
  const liveCalls = useLiveAgentCalls(item.backendId, item.id);
  const selectedKey = useStore(selectedConversation, (key) => {
    if (!key) return null;
    if (key === conversationKey(item.backendId, item.id)) return key;
    if (sideChats.some((side) => key === conversationKey(side.backendId, side.id))) return key;
    const prefix = `${item.backendId}:`;
    if (key.startsWith(prefix)) {
      const bareId = key.slice(prefix.length);
      if (childManifests.some((c) => c.id === bareId) || liveCalls?.some((c) => c.childConversationId === bareId)) {
        return key;
      }
    }
    return null;
  });

  const parentSelected = selectedKey !== null;
  const selectedBareId = selectedKey?.startsWith(`${item.backendId}:`) ? selectedKey.slice(item.backendId.length + 1) : undefined;

  const visibleSides = useMemo(() => visibleSideChats({
    children: sideChats,
    parentSelected,
    selectedId: selectedBareId,
    isActive: (side) => side.status === 'running' || side.status === 'waiting_permission',
    limit: expandedSides ? Math.max(sideChats.length, SIDEBAR_AGENT_CALL_LIMIT) : SIDEBAR_AGENT_CALL_LIMIT,
  }), [expandedSides, parentSelected, selectedBareId, sideChats]);

  const calls = useMemo(() => sidebarAgentCalls({
    live: liveCalls,
    children: childManifests,
    selected: parentSelected,
    limit: expandedCalls ? Math.max(childManifests.length + (liveCalls?.length ?? 0), SIDEBAR_AGENT_CALL_LIMIT) : SIDEBAR_AGENT_CALL_LIMIT,
  }), [childManifests, expandedCalls, liveCalls, parentSelected]);

  const itemKey = conversationKey(item.backendId, item.id);
  return (
    <View>
      <ConversationRow
        item={item}
        depth={depth}
        pinned={ctx.pins.has(itemKey)}
        onOpen={ctx.onOpen}
        onActions={ctx.onActions}
      />
      {visibleSides.items.map((side) => (
        <ConversationRow
          key={side.id}
          item={side}
          depth={depth + 1}
          pinned={ctx.pins.has(conversationKey(side.backendId, side.id))}
          onOpen={ctx.onOpen}
          onActions={ctx.onActions}
        />
      ))}
      {visibleSides.hidden > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpandedSides(true)}
          className="py-1.5 active:opacity-70"
          style={{ paddingLeft: 8 + (depth + 1) * 20 }}
        >
          <Text size="xs" className="text-muted">{t('sidebar.sideChatsMore', { count: visibleSides.hidden })}</Text>
        </Pressable>
      ) : null}
      {calls.items.map((call) => (
        <NestedAgentCallRow
          key={call.childConversationId}
          backendId={item.backendId}
          parentId={item.id}
          call={call}
          depth={depth + 1}
        />
      ))}
      {calls.hidden > 0 ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpandedCalls(true)}
          className="py-1.5 active:opacity-70"
          style={{ paddingLeft: 8 + (depth + 1) * 20 }}
        >
          <Text size="xs" className="text-muted">{t('sidebar.agentCallsMore', { count: calls.hidden })}</Text>
        </Pressable>
      ) : null}
    </View>
  );
});

const EMPTY_CHILD_MAP: ReadonlyMap<string, ConversationManifest[]> = new Map();
const prevChildCache = new Map<string, { children: ConversationManifest[]; map: Map<string, ConversationManifest[]> }>();

/**
 * Memoizes `agentCallChildrenByParent` per backend by child-manifest identity:
 * streaming updates on ordinary conversations never allocate a new map or
 * re-render expanded `WorkspaceConversations`.
 */
function agentChildrenForBackend(backendId: string, conversations: readonly ConversationItem[] | undefined): ReadonlyMap<string, ConversationManifest[]> {
  if (!conversations?.length) return EMPTY_CHILD_MAP;
  let children: ConversationManifest[] | null = null;
  for (const entry of conversations) {
    if (entry.manifest.parentConversationId) {
      if (!children) children = [];
      children.push(entry.manifest);
    }
  }
  if (!children) {
    prevChildCache.delete(backendId);
    return EMPTY_CHILD_MAP;
  }
  const previous = prevChildCache.get(backendId);
  if (previous && previous.children.length === children.length
    && previous.children.every((manifest, index) => manifest === children![index])) {
    return previous.map;
  }
  const map = agentCallChildrenByParent(children);
  prevChildCache.set(backendId, { children, map });
  return map;
}

const EMPTY_BACKEND_LINKS: Record<string, { sourceConversationId: string }> = {};
const prevBackendLinks = new Map<string, { source: Record<string, { sourceConversationId: string }>; slice: Record<string, { sourceConversationId: string }> }>();

function backendLinksFor(backendId: string, allLinks: Record<string, { sourceConversationId: string }>): Record<string, { sourceConversationId: string }> {
  const previous = prevBackendLinks.get(backendId);
  if (previous && previous.source === allLinks) return previous.slice;
  const prefix = `${backendId}:`;
  const slice: Record<string, { sourceConversationId: string }> = {};
  let count = 0;
  for (const [key, link] of Object.entries(allLinks)) {
    if (key.startsWith(prefix)) {
      slice[key.slice(prefix.length)] = link;
      count += 1;
    }
  }
  if (count === 0) {
    prevBackendLinks.set(backendId, { source: allLinks, slice: EMPTY_BACKEND_LINKS });
    return EMPTY_BACKEND_LINKS;
  }
  if (previous) {
    const prevKeys = Object.keys(previous.slice);
    if (prevKeys.length === count && prevKeys.every((k) => previous.slice[k]?.sourceConversationId === slice[k]?.sourceConversationId)) {
      prevBackendLinks.set(backendId, { source: allLinks, slice: previous.slice });
      return previous.slice;
    }
  }
  prevBackendLinks.set(backendId, { source: allLinks, slice });
  return slice;
}

const WorkspaceConversations = memo(function WorkspaceConversations({
  workspace,
  conversations,
  snippets,
  depth,
  ctx,
}: {
  workspace: WorkspaceNode['workspace'];
  conversations: readonly ConversationItem[];
  snippets?: WorkspaceNode['snippets'];
  depth: number;
  ctx: TreeContext;
}) {
  const t = useT();
  const [shown, setShown] = useState(PAGE);
  const backendLinks = useStore(liveTranscripts.links, (all) => backendLinksFor(workspace.backendId, all));
  const agentChildrenByParent = useStore(
    conversationList.byBackend,
    (all) => (ctx.searching ? EMPTY_CHILD_MAP : agentChildrenForBackend(workspace.backendId, all[workspace.backendId]?.conversations)),
  );

  const { top, childrenOf } = useMemo(
    () => (ctx.searching ? { top: conversations, childrenOf: new Map<string, ConversationItem[]>() } : nestSideChats(conversations, backendLinks)),
    [backendLinks, conversations, ctx.searching],
  );

  return (
    <>
      {top.slice(0, shown).map((item) => {
        if (ctx.searching) {
          const itemKey = conversationKey(item.backendId, item.id);
          return (
            <ConversationRow
              key={item.id}
              item={item}
              depth={depth + 1}
              pinned={ctx.pins.has(itemKey)}
              snippet={snippets?.get(item.id)}
              onOpen={ctx.onOpen}
              onActions={ctx.onActions}
            />
          );
        }
        return (
          <ConversationBranch
            key={item.id}
            item={item}
            depth={depth + 1}
            ctx={ctx}
            sideChats={childrenOf.get(item.id) ?? EMPTY_SIDE_CHATS}
            childManifests={agentChildrenByParent.get(item.id) ?? EMPTY_MANIFESTS}
          />
        );
      })}
      {top.length === 0 ? (
        <Text size="xs" className="py-2 text-muted" style={{ paddingLeft: 8 + (depth + 1) * 20 }}>
          {t('sidebar.noConversations')}
        </Text>
      ) : null}
      {top.length > PAGE ? (
        <View className="flex-row justify-between" style={{ paddingLeft: (depth + 1) * 20 }}>
          {top.length > shown ? (
            <Button size="sm" variant="ghost" onPress={() => setShown((count) => count + PAGE)}>{t('sidebar.showMore')}</Button>
          ) : <View />}
          {shown > PAGE ? <Button size="sm" variant="ghost" onPress={() => setShown(PAGE)}>{t('sidebar.collapse')}</Button> : null}
        </View>
      ) : null}
    </>
  );
});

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
        <WorkspaceConversations
          workspace={workspace}
          conversations={conversations}
          snippets={node.snippets}
          depth={depth}
          ctx={ctx}
        />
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
