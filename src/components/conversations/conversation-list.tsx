import { router, useGlobalSearchParams, useSegments } from 'expo-router';
import { useCallback, useContext, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View, type ScrollViewInstance, type TextInputInstance } from 'react-native';
import { useT } from '../../i18n';
import { conversationList, conversationTextIndex } from '../../session';
import type { SearchSnippet } from '../../session/conversationSearch';
import { backendLabelColor, isPaired, type BackendProfile } from '../../session/backends';
import { badgeAt, conversationKey, listedConversation, type BackendConversations as BackendList, type ConversationItem } from '../../session/conversations';
import { newConversationAgent } from '../../session/models';
import { links } from '../../session/links';
import { useShortcuts } from '../../session/shortcuts';
import { sidebar, sidebarTree } from '../../session/sidebar';
import { createMergedSidebarTreeBuilder, createSidebarTreeBuilder, foldKey, hiddenWorkspaceCount, nodeWorkspaces, type SidebarSource, type TreeNode } from '../../session/sidebarTree';
import { useStore } from '../../session/store';
import { useListedBackends } from '../../session/useBackends';
import { useBackendConversations, usePins } from '../../session/useConversations';
import { useLinkStatus } from '../../session/useLinks';
import { ConnectionChip } from '../backends/connection-chip';
import { GrantNotices } from '../history/grant-notices';
import { RecoveryNotices } from '../history/recovery-notices';
import { useOpenDetail } from '../layout/use-open-detail';
import { iconSource } from '../icon';
import { useNotify } from '../notify';
import { SearchInput } from '../search-input';
import { selectedConversation } from './selection';
import { ListOnScreen } from './sidebar-icons';
import { AppSections } from '../layout/app-sections';
import { ConversationActionsSheet } from './conversation-actions';
import { WorkspaceActionsSheet, type WorkspaceMenuTarget } from './workspace-actions';
import { TreeBranch, type TreeBackend, type TreeContext } from './workspace-tree';
import { Button } from '@todex/beui/beui/components/button';
import { Heading, Text } from '../text';
import { Spinner } from '../spinner';
import { perfNote, perfTime, usePerfCommits } from '../../dev/jsBlockProbe';

/** Fold keys of the workspace that holds `selected` (or its parent for an Agent Calling child) and of the group and tag sections around it. */
function resolveRevealTarget(selected: string): string {
  const colon = selected.indexOf(':');
  if (colon <= 0) return selected;
  const backendId = selected.slice(0, colon);
  const conversationId = selected.slice(colon + 1);
  const parentId = conversationList.find(backendId, conversationId)?.manifest.parentConversationId;
  return parentId ? conversationKey(backendId, parentId) : selected;
}

function revealPath(nodes: TreeNode[], selected: string): { workspace: string; folders: string[] } | null {
  const target = resolveRevealTarget(selected);
  for (const node of nodes) {
    const workspaces = node.kind === 'workspace' ? [node] : nodeWorkspaces(node);
    const hit = workspaces.find((entry) => entry.conversations.some((item) => conversationKey(item.backendId, item.id) === target));
    if (!hit) continue;
    const workspace = foldKey(hit.workspace.backendId, hit.workspace.id);
    if (node.kind === 'workspace') return { workspace, folders: [] };
    const group = node.kind === 'group' ? node : node.entries.find((entry) => entry.kind === 'group' && entry.workspaces.includes(hit));
    const folders = [node.kind === 'tag' ? node.fold : '', group?.kind === 'group' ? group.fold : ''].filter(Boolean);
    return { workspace, folders };
  }
  return null;
}

/** Picking a conversation opens the branches around it; folding them again afterwards is left alone (as on the desktop). */
function useRevealSelected(tree: TreeNode[], selected: string | null, loaded: boolean, query: string): void {
  useEffect(() => {
    if (!selected || !loaded || query) return;
    const path = revealPath(tree, selected);
    if (path) sidebarTree.reveal(path.workspace, path.folders);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a newly picked conversation (or the first load) reveals
  }, [selected, loaded]);
}

/** A workspace row's `+`: a draft there with the agent the desktop would pick. Reads the list and agents when pressed, so it stays the same while they change. */
function useNewConversation(): (backendId: string, workspaceId: string) => void {
  const t = useT();
  const notify = useNotify();
  const openDetail = useOpenDetail();
  return useCallback((backendId: string, workspaceId: string) => {
    const { conversations } = conversationList.data(backendId);
    const providers = links.statuses.get()[backendId]?.providers ?? [];
    const current = selectedConversation.get();
    const active = conversations.find((item) => conversationKey(item.backendId, item.id) === current)?.id ?? null;
    const provider = newConversationAgent({ providers, conversations, activeConversationId: active, workspaceId });
    if (!provider) {
      notify({ status: 'warning', title: t('alert.noAgent'), description: t('alert.noAgentHint') });
      return;
    }
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: 'new', workspaceId, provider } });
  }, [notify, t, openDetail]);
}

function useTreeLabels() {
  const t = useT();
  return useMemo(() => ({ noWorkspace: t('sidebar.noWorkspace'), unnamedGroup: t('sidebar.newGroupName'), untagged: t('sidebar.untagged') }), [t]);
}

/**
 * While searching, what matches a conversation's message text (the in-memory
 * index of the chats opened in this run): a new function when the indexed
 * text moved, so the tree is filtered again. Nothing when not searching.
 */
function useContentMatch(query: string): ((item: ConversationItem) => SearchSnippet | null) | undefined {
  const version = useStore(conversationTextIndex.version, (value) => (query ? value : 0));
  return useMemo(
    () => (query ? (item: ConversationItem) => conversationTextIndex.snippet(item.backendId, item.id, query) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` stands for the index's contents, which the function reads
    [query, version],
  );
}

/** Pair or re-pair, for a backend that is not paired or whose link failed; nothing otherwise. */
function PairButton({ profile }: { profile: BackendProfile }) {
  const t = useT();
  const link = useLinkStatus(profile.id);
  if (isPaired(profile) && link.phase !== 'error') return null;
  return (
    <Button size="sm" variant="secondary" className="self-start" onPress={() => (profile.mesh ? router.push('/settings/mesh') : router.push({ pathname: '/backends/[id]', params: { id: profile.id } }))}>{isPaired(profile) ? t('pair.repair') : t('backends.pair')}</Button>
  );
}

function BackendHeader({ profile }: { profile: BackendProfile }) {
  return (
    <View className="mb-1 flex-row items-center gap-2 px-2">
      <View className="size-2.5 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />
      <Heading size="sm" className="flex-1">{profile.name}</Heading>
      <ConnectionChip profile={profile} />
    </View>
  );
}

/** The merged list has no section per backend: a backend that must pair again, or whose link failed, gets this line instead. */
function BackendAttention({ profile }: { profile: BackendProfile }) {
  const link = useLinkStatus(profile.id);
  if (isPaired(profile) && link.phase !== 'error') return null;
  return (
    <View className="gap-1">
      <BackendHeader profile={profile} />
      <PairButton profile={profile} />
    </View>
  );
}

type TreeProps = {
  query: string;
  pins: ReadonlySet<string>;
  selected: string | null;
  onOpen: (item: ConversationItem) => void;
  onActions: (item: ConversationItem) => void;
  onWorkspaceMenu: (target: WorkspaceMenuTarget) => void;
};

const NO_HIDDEN: ReadonlySet<string> = new Set();

/** The pinned workspaces as a set, the same one while they do not change. */
function usePinnedWorkspaces(): ReadonlySet<string> {
  const pinned = useStore(sidebarTree.state, (state) => state.pinnedWorkspaces);
  return useMemo(() => new Set(pinned), [pinned]);
}
const NO_BACKENDS: ReadonlyMap<string, TreeBackend> = new Map();

const SEARCH_DEBOUNCE_MS = 150;

/**
 * Returns a stable `seen` snapshot that only updates when a listed conversation's
 * badge (unread/issue vs cleared) actually flips — preventing 400 ms `markSeen`
 * updates on an already-running chat from rebuilding every backend's tree.
 */
function useTreeSeen(conversations: readonly ConversationItem[]): Record<string, number> {
  const badgeKey = useStore(conversationList.seen, (seen) => {
    let key = '';
    for (const item of conversations) {
      if (!listedConversation(item)) continue;
      const badge = badgeAt(item, seen[conversationKey(item.backendId, item.id)]);
      if (badge === 'unread' || badge === 'issue') key += `${item.backendId}:${item.id}:${badge}\n`;
    }
    return key;
  });
  return useMemo(() => {
    const current = conversationList.seen.get();
    return badgeKey.length >= 0 ? { ...current } : current;
  }, [badgeKey]);
}

/** Retains search title-decryption demand only while `active` is true (releases on clear). */
function useSearchTitles(backendIds: readonly string[], active: boolean): void {
  const key = backendIds.join('\n');
  useEffect(() => {
    if (!active || !key) return;
    const releases = key.split('\n').map((id) => conversationList.retainSearchTitles(id));
    return () => { for (const release of releases) release(); };
  }, [active, key]);
}

function SelectedRevealer({ tree, loaded, query }: { tree: TreeNode[]; loaded: boolean; query: string }) {
  const selected = useStore(selectedConversation);
  useRevealSelected(tree, selected, loaded, query);
  return null;
}

/** One backend's workspaces, groups or tags, and conversations: the desktop's unified sidebar tree. */
function BackendConversations({ profile, showHeader, query, pins, onOpen, onActions, onWorkspaceMenu }: Omit<TreeProps, 'selected'> & {
  profile: BackendProfile;
  showHeader: boolean;
}) {
  const t = useT();
  const data = useBackendConversations(profile.id);
  const backendIds = useMemo(() => [profile.id], [profile.id]);
  useSearchTitles(backendIds, Boolean(query));
  const seen = useTreeSeen(data.conversations);
  const tagView = useStore(sidebarTree.state, (state) => state.tagView);
  const labels = useTreeLabels();
  // Keeps the nodes a change does not reach, so the memoized branches under them do not render again.
  const pinnedWorkspaces = usePinnedWorkspaces();
  const contentMatch = useContentMatch(query);
  const [buildTree] = useState(createSidebarTreeBuilder);
  const tree = useMemo(
    () => perfTime('sidebar tree', () => buildTree(data, { pins, seen, query, tagView, labels, pinnedWorkspaces, contentMatch })),
    [buildTree, data, pins, seen, query, tagView, labels, pinnedWorkspaces, contentMatch],
  );
  const onNew = useNewConversation();
  const searching = Boolean(query);
  const ctx = useMemo<TreeContext>(
    () => ({ backends: NO_BACKENDS, searching, pins, onOpen, onActions, onNew, onWorkspaceMenu }),
    [searching, pins, onOpen, onActions, onNew, onWorkspaceMenu],
  );
  const empty = !data.conversations.some(listedConversation);
  // The cached list shows until the backend answers.
  const shown = data.loadedAt > 0 || data.fromCache === true;
  // The probe's mark for when a backend's rows first show (cached or answered).
  useEffect(() => { if (shown) perfNote(`list shown ${data.fromCache === true && !data.loadedAt ? 'cached' : 'answered'}`); }, [shown, data.fromCache, data.loadedAt]);
  return (
    <View className="gap-1">
      <SelectedRevealer tree={tree} loaded={data.loadedAt > 0} query={query} />
      {showHeader ? <BackendHeader profile={profile} /> : null}
      <PairButton profile={profile} />
      {data.loading && !shown ? <Spinner size="small" className="self-start px-2" /> : null}
      {shown ? tree.map((node) => <TreeBranch key={node.key} node={node} depth={0} ctx={ctx} />) : null}
      {data.loadedAt && (query ? !tree.length : empty) ? (
        <Text size="sm" className="px-2 text-muted">{query ? t('conversations.noMatches', { query }) : t('conversations.empty')}</Text>
      ) : null}
    </View>
  );
}

const EMPTY_DATA: BackendList = { workspaces: [], conversations: [], loading: false, error: '', loadedAt: 0 };

function MergedSelectedRevealer({ tree, profiles, all, query }: {
  tree: TreeNode[];
  profiles: readonly BackendProfile[];
  all: Record<string, BackendList>;
  query: string;
}) {
  const selected = useStore(selectedConversation);
  const selectedLoaded = Boolean(selected && profiles.some((profile) => selected.startsWith(`${profile.id}:`) && (all[profile.id]?.loadedAt ?? 0) > 0));
  useRevealSelected(tree, selected, selectedLoaded, query);
  return null;
}

/**
 * Every backend's workspaces in one tree, as the desktop's sidebar lists
 * them: one "None" row per backend (a group of them when there are several)
 * and each workspace marked with its backend's dot.
 */
function MergedConversations({ profiles, query, pins, onOpen, onActions, onWorkspaceMenu }: Omit<TreeProps, 'selected'> & { profiles: BackendProfile[] }) {
  const t = useT();
  const pinnedWorkspaces = usePinnedWorkspaces();
  const all = useStore(conversationList.byBackend);
  const backendIds = useMemo(() => profiles.map((profile) => profile.id), [profiles]);
  useSearchTitles(backendIds, Boolean(query));
  const tagView = useStore(sidebarTree.state, (state) => state.tagView);
  const labels = useTreeLabels();
  // The cached list shows until the backend answers.
  const sources = useMemo<SidebarSource[]>(() => profiles.flatMap((profile) => {
    const data = all[profile.id] ?? EMPTY_DATA;
    return data.loadedAt > 0 || data.fromCache === true ? [{ backendId: profile.id, name: profile.name, data }] : [];
  }), [profiles, all]);
  const allListed = useMemo(() => sources.flatMap((source) => source.data.conversations), [sources]);
  const seen = useTreeSeen(allListed);
  // As on the desktop, the workspaces of backends that are not connected are hidden until revealed (a search lists them).
  const phases = useStore(links.statuses, (statuses) => profiles.map((profile) => `${profile.id}\t${statuses[profile.id]?.phase ?? ''}`).join('\n'));
  const showOffline = useStore(sidebarTree.state, (state) => state.showOfflineWorkspaces);
  const offline = useMemo(() => new Set(phases.split('\n').flatMap((line) => {
    const [id = '', phase = ''] = line.split('\t');
    return id && phase !== 'open' ? [id] : [];
  })), [phases]);
  const offlineCount = useMemo(() => hiddenWorkspaceCount(sources, offline), [sources, offline]);
  const hiddenBackends = showOffline ? NO_HIDDEN : offline;
  const contentMatch = useContentMatch(query);
  const [buildTree] = useState(createMergedSidebarTreeBuilder);
  const tree = useMemo(
    () => perfTime('sidebar tree merged', () => buildTree(sources, { pins, seen, query, tagView, labels, pinnedWorkspaces, hiddenBackends, contentMatch })),
    [buildTree, sources, pins, seen, query, tagView, labels, pinnedWorkspaces, hiddenBackends, contentMatch],
  );
  const onNew = useNewConversation();
  const backends = useMemo(() => new Map(profiles.map((profile) => [profile.id, { name: profile.name, color: backendLabelColor(profile) }])), [profiles]);
  const searching = Boolean(query);
  const ctx = useMemo<TreeContext>(
    () => ({ backends, searching, pins, onOpen, onActions, onNew, onWorkspaceMenu }),
    [backends, searching, pins, onOpen, onActions, onNew, onWorkspaceMenu],
  );
  const loading = !sources.length && profiles.some((profile) => all[profile.id]?.loading);
  // The probe's mark for when rows first show (cached or answered), as in `BackendConversations`.
  const shownRows = sources.length > 0;
  const shownFrom = sources.some((source) => source.data.loadedAt > 0) ? 'answered' : 'cached';
  useEffect(() => { if (shownRows) perfNote(`list shown ${shownFrom}`); }, [shownRows, shownFrom]);
  const loaded = profiles.some((profile) => (all[profile.id]?.loadedAt ?? 0) > 0);
  const empty = !sources.some((source) => source.data.conversations.some(listedConversation));
  return (
    <View className="gap-1">
      <MergedSelectedRevealer tree={tree} profiles={profiles} all={all} query={query} />
      {profiles.map((profile) => <BackendAttention key={profile.id} profile={profile} />)}
      {loading ? <Spinner size="small" className="self-start px-2" /> : null}
      {tree.map((node) => <TreeBranch key={node.key} node={node} depth={0} ctx={ctx} />)}
      {!query && offlineCount > 0 ? (
        <Button size="sm" variant="ghost" className="self-start" onPress={() => sidebarTree.setShowOfflineWorkspaces(!showOffline)}>
          {showOffline ? t('sidebar.hideOfflineWorkspaces', { n: offlineCount }) : t('sidebar.showOfflineWorkspaces', { n: offlineCount })}
        </Button>
      ) : null}
      {loaded && (query ? !tree.length : empty) ? (
        <Text size="sm" className="px-2 text-muted">{query ? t('conversations.noMatches', { query }) : t('conversations.empty')}</Text>
      ) : null}
    </View>
  );
}

/** The conversation open in the detail pane, as a `conversationKey`. */
function useSelectedConversation(): string | null {
  const segments = useSegments();
  const params = useGlobalSearchParams<{ backendId?: string; conversationId?: string }>();
  if (segments[0] !== 'c' || !params.backendId || !params.conversationId) return null;
  return conversationKey(params.backendId, params.conversationId);
}

/**
 * Every backend's workspaces and conversations, with search and pull to refresh:
 * the phone's home screen, and the sidebar of the wide layout (`inSidebar`).
 */
export function ConversationList({ inSidebar = false }: { inSidebar?: boolean }) {
  usePerfCommits('conversation list');
  const t = useT();
  const profiles = useListedBackends();
  const pins = usePins();
  const pinSet = useMemo(() => new Set(pins), [pins]);
  const selected = useSelectedConversation();
  // Rows read it from the store, so a new selection renders only theirs.
  useLayoutEffect(() => {
    selectedConversation.set(selected);
  }, [selected]);
  const openDetail = useOpenDetail();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const normalizedQuery = query.trim().toLowerCase();
  useEffect(() => {
    if (!normalizedQuery) return;
    const timer = setTimeout(() => setDebouncedQuery(normalizedQuery), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [normalizedQuery]);
  const trimmed = useDeferredValue(normalizedQuery ? debouncedQuery : '');
  const [refreshing, setRefreshing] = useState(false);
  const [actionsFor, setActionsFor] = useState<ConversationItem | null>(null);
  const [workspaceMenu, setWorkspaceMenu] = useState<WorkspaceMenuTarget | null>(null);
  const tagView = useStore(sidebarTree.state, (state) => state.tagView);
  const merged = useStore(sidebarTree.state, (state) => state.layout === 'merged');
  const scrollRef = useRef<ScrollViewInstance>(null);
  const searchRef = useRef<TextInputInstance>(null);
  // The desktop's Mod+L quick search: expands a collapsed sidebar and focuses the search
  // (on a phone, while the list is the screen shown).
  const onScreen = useContext(ListOnScreen);
  useShortcuts({
    quickSearch: () => {
      if (inSidebar) sidebar.setCollapsed(false);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      searchRef.current?.focus();
    },
  }, onScreen);

  const refresh = async () => {
    setRefreshing(true);
    for (const profile of profiles) if (links.link(profile.id)?.status.get().phase !== 'open') links.retry(profile.id);
    await Promise.all(profiles.map((profile) => conversationList.refresh(profile.id)));
    setRefreshing(false);
  };
  const open = useCallback(
    (item: ConversationItem) => openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: item.backendId, conversationId: item.id } }),
    [openDetail],
  );
  // Deleting the conversation the detail pane shows leaves it.
  const deleted = actionsFor && conversationKey(actionsFor.backendId, actionsFor.id) === selected ? () => router.dismissTo('/') : undefined;

  return (
    <>
      <ScrollView
        ref={scrollRef}
        // The sidebar sits below its own bar, not under the transparent native header.
        contentInsetAdjustmentBehavior={inSidebar ? 'never' : 'automatic'}
        className="flex-1 bg-background"
        contentContainerClassName={inSidebar ? 'gap-4 px-2 pb-6 pt-1' : 'gap-4 px-3 pb-10 pt-2'}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} />}
      >
        {/* The desktop sidebar's order: search, the primary entries, then the workspaces. */}
        <SearchInput inputRef={searchRef} value={query} onChangeText={setQuery} placeholder={t('sidebar.searchPlaceholder')} />
        {/* Message text is decrypted only by opening a chat, and kept in memory only: say what a search covers. */}
        {trimmed ? <Text size="xs" className="-mt-2 px-2 text-muted">{t('sidebar.searchMessagesHint')}</Text> : null}
        {!query ? <AppSections /> : null}
        <View className="flex-row items-center gap-2 px-2">
          <Text size="xs" className="flex-1 font-medium uppercase text-muted">{t('sidebar.workspaces')}</Text>
          <Button size="icon" variant="ghost" accessibilityLabel={t('sidebar.newWorkspace')} onPress={() => router.push('/workspaces/edit')} icon={iconSource('add')} />
          <Button size="icon" variant={tagView ? 'secondary' : 'ghost'} accessibilityLabel={t('sidebar.groupByTags')} accessibilityState={{ selected: tagView }} onPress={() => sidebarTree.toggleTagView()} icon={iconSource('pricetags-outline')} />
        </View>
        <GrantNotices profiles={profiles} />
        <RecoveryNotices profiles={profiles} />
        {merged ? (
          <MergedConversations
            profiles={profiles}
            query={trimmed}
            pins={pinSet}
            onOpen={open}
            onActions={setActionsFor}
            onWorkspaceMenu={setWorkspaceMenu}
          />
        ) : profiles.map((profile) => (
          <BackendConversations
            key={profile.id}
            profile={profile}
            showHeader={profiles.length > 1}
            query={trimmed}
            pins={pinSet}
            onOpen={open}
            onActions={setActionsFor}
            onWorkspaceMenu={setWorkspaceMenu}
          />
        ))}
        {__DEV__ ? (
          <Button variant="ghost" onPress={() => router.push('/dev/diagnostics')}>{t('diagnostics.title')}</Button>
        ) : null}
      </ScrollView>
      <ConversationActionsSheet item={actionsFor} onClose={() => setActionsFor(null)} onDeleted={deleted} />
      <WorkspaceActionsSheet target={workspaceMenu} onClose={() => setWorkspaceMenu(null)} />
    </>
  );
}
