import { router, useGlobalSearchParams, useSegments } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useT } from '../../i18n';
import { conversationList } from '../../session';
import { backendLabelColor, isPaired, type BackendProfile } from '../../session/backends';
import { conversationKey, listedConversation, type ConversationItem } from '../../session/conversations';
import { newConversationAgent } from '../../session/models';
import { links } from '../../session/links';
import { sidebarTree } from '../../session/sidebar';
import { createSidebarTreeBuilder, nodeWorkspaces, type TreeNode } from '../../session/sidebarTree';
import { useStore } from '../../session/store';
import { useBackends } from '../../session/useBackends';
import { useBackendConversations, usePins, useSeen } from '../../session/useConversations';
import { useLinkStatus } from '../../session/useLinks';
import { ConnectionChip } from '../backends/connection-chip';
import { GrantNotices } from '../history/grant-notices';
import { RecoveryNotices } from '../history/recovery-notices';
import { useOpenDetail } from '../layout/use-open-detail';
import { Icon } from '../icon';
import { useNotify } from '../notify';
import { SearchInput } from '../search-input';
import { Button, ButtonText } from '../ui/button';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { AppSections } from '../layout/app-sections';
import { ConversationActionsSheet } from './conversation-actions';
import { TreeBranch, foldKey, type TreeContext } from './workspace-tree';

/** Fold keys of the group and tag sections around the workspace that holds `selected`. */
function revealPath(nodes: TreeNode[], selected: string): { workspaceId: string; folders: string[] } | null {
  for (const node of nodes) {
    const workspaces = node.kind === 'workspace' ? [node] : nodeWorkspaces(node);
    const hit = workspaces.find((entry) => entry.conversations.some((item) => conversationKey(item.backendId, item.id) === selected));
    if (!hit) continue;
    if (node.kind === 'workspace') return { workspaceId: hit.workspace.id, folders: [] };
    const group = node.kind === 'group' ? node : node.entries.find((entry) => entry.kind === 'group' && entry.workspaces.includes(hit));
    const folders = [node.kind === 'tag' ? node.key : '', group?.kind === 'group' ? group.id : ''].filter(Boolean);
    return { workspaceId: hit.workspace.id, folders };
  }
  return null;
}

/** One backend's workspaces, groups or tags, and conversations: the desktop's unified sidebar tree. */
function BackendConversations({ profile, showHeader, query, pins, selected, onOpen, onActions }: {
  profile: BackendProfile;
  showHeader: boolean;
  query: string;
  pins: ReadonlySet<string>;
  selected: string | null;
  onOpen: (item: ConversationItem) => void;
  onActions: (item: ConversationItem) => void;
}) {
  const t = useT();
  const notify = useNotify();
  const openDetail = useOpenDetail();
  const data = useBackendConversations(profile.id);
  const seen = useSeen();
  const link = useLinkStatus(profile.id);
  const tagView = useStore(sidebarTree.state, (state) => state.tagView);
  const labels = useMemo(() => ({ noWorkspace: t('sidebar.noWorkspace'), unnamedGroup: t('sidebar.newGroupName'), untagged: t('sidebar.untagged') }), [t]);
  // Keeps the nodes a change does not reach, so the memoized branches under them do not render again.
  const [buildTree] = useState(createSidebarTreeBuilder);
  const tree = useMemo(
    () => buildTree(data, { pins, seen, query, tagView, labels }),
    [buildTree, data, pins, seen, query, tagView, labels],
  );
  // Picking a conversation opens the branches around it; folding them again afterwards is left alone (as on the desktop).
  const loaded = data.loadedAt > 0;
  useEffect(() => {
    if (!selected || !loaded || query) return;
    const path = revealPath(tree, selected);
    if (path) sidebarTree.reveal(foldKey(profile.id, path.workspaceId), path.folders.map((id) => foldKey(profile.id, id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a newly picked conversation (or the first load) reveals
  }, [selected, loaded]);
  // Reads the list and agents when pressed, so it stays the same while they change.
  const onNew = useCallback((workspaceId: string) => {
    const { conversations } = conversationList.data(profile.id);
    const providers = links.statuses.get()[profile.id]?.providers ?? [];
    const active = conversations.find((item) => conversationKey(item.backendId, item.id) === selected)?.id ?? null;
    const provider = newConversationAgent({ providers, conversations, activeConversationId: active, workspaceId });
    if (!provider) {
      notify({ status: 'warning', title: t('alert.noAgent'), description: t('alert.noAgentHint') });
      return;
    }
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: profile.id, conversationId: 'new', workspaceId, provider } });
  }, [profile.id, selected, notify, t, openDetail]);
  const searching = Boolean(query);
  const ctx = useMemo<TreeContext>(
    () => ({ backendId: profile.id, searching, pins, selected, onOpen, onActions, onNew }),
    [profile.id, searching, pins, selected, onOpen, onActions, onNew],
  );
  const empty = !data.conversations.some(listedConversation);
  return (
    <View className="gap-1">
      {showHeader ? (
        <View className="mb-1 flex-row items-center gap-2 px-2">
          <View className="size-2.5 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />
          <Text variant="body-2" weight="semibold" className="flex-1" numberOfLines={1}>{profile.name}</Text>
          <ConnectionChip profile={profile} />
        </View>
      ) : null}
      {!isPaired(profile) || link.phase === 'error' ? (
        <Button size="sm" variant="secondary" className="self-start" onPress={() => router.push({ pathname: '/backends/[id]', params: { id: profile.id } })}>
          <ButtonText>{isPaired(profile) ? t('pair.repair') : t('backends.pair')}</ButtonText>
        </Button>
      ) : null}
      {data.loading && !data.loadedAt ? <Spinner size="small" className="self-start px-2" /> : null}
      {data.loadedAt ? tree.map((node) => <TreeBranch key={node.key} node={node} depth={0} ctx={ctx} />) : null}
      {data.loadedAt && (query ? !tree.length : empty) ? (
        <Text variant="body-2" tone="secondary" className="px-2">{query ? t('conversations.noMatches', { query }) : t('conversations.empty')}</Text>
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
  const t = useT();
  const { profiles } = useBackends();
  const pins = usePins();
  const pinSet = useMemo(() => new Set(pins), [pins]);
  const selected = useSelectedConversation();
  const openDetail = useOpenDetail();
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [actionsFor, setActionsFor] = useState<ConversationItem | null>(null);
  const tagView = useStore(sidebarTree.state, (state) => state.tagView);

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
        // The sidebar sits below its own bar, not under the transparent native header.
        contentInsetAdjustmentBehavior={inSidebar ? 'never' : 'automatic'}
        className={inSidebar ? 'flex-1 bg-background-secondary-default' : 'flex-1 bg-background-full'}
        contentContainerClassName={inSidebar ? 'gap-4 px-2 pb-6 pt-1' : 'gap-4 px-3 pb-10 pt-2'}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} />}
      >
        {/* The desktop sidebar's order: search, the primary entries, then the workspaces. */}
        <SearchInput value={query} onChangeText={setQuery} placeholder={t('sidebar.searchPlaceholder')} />
        {!query ? <AppSections /> : null}
        <View className="flex-row items-center gap-2 px-2">
          <Text variant="caption-1" weight="semibold" tone="tertiary" className="flex-1 tracking-wide uppercase">{t('sidebar.workspaces')}</Text>
          <Button
            size="icon"
            variant="ghost"
            className={tagView ? 'size-8 min-h-8 min-w-8 rounded-lg bg-background-tertiary-default' : 'size-8 min-h-8 min-w-8 rounded-lg'}
            accessibilityLabel={t('sidebar.groupByTags')}
            accessibilityState={{ selected: tagView }}
            onPress={() => sidebarTree.toggleTagView()}
          >
            <Icon name="pricetags-outline" size={15} className={tagView ? 'text-text-primary' : 'text-foreground-icon-secondary'} />
          </Button>
        </View>
        <GrantNotices profiles={profiles} />
        <RecoveryNotices profiles={profiles} />
        {profiles.map((profile) => (
          <BackendConversations
            key={profile.id}
            profile={profile}
            showHeader={profiles.length > 1}
            query={query.trim().toLowerCase()}
            pins={pinSet}
            selected={selected}
            onOpen={open}
            onActions={setActionsFor}
          />
        ))}
        {__DEV__ ? (
          <Button variant="ghost" onPress={() => router.push('/dev/diagnostics')}><ButtonText>{t('diagnostics.title')}</ButtonText></Button>
        ) : null}
      </ScrollView>
      <ConversationActionsSheet item={actionsFor} onClose={() => setActionsFor(null)} onDeleted={deleted} />
    </>
  );
}
