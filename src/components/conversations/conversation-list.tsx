import { router, useGlobalSearchParams, useSegments } from 'expo-router';
import { Button, Description, SearchField, Spinner, Typography } from 'heroui-native';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useT } from '../../i18n';
import { conversationList } from '../../session';
import { backendLabelColor, isPaired, type BackendProfile } from '../../session/backends';
import { conversationKey, orderedWorkspaces, workspaceConversations, type ConversationItem } from '../../session/conversations';
import { links } from '../../session/links';
import { useBackends } from '../../session/useBackends';
import { useBackendConversations, usePins, useSeen } from '../../session/useConversations';
import { useLinkStatus } from '../../session/useLinks';
import { ConnectionChip } from '../backends/connection-chip';
import { GrantNotices } from '../history/grant-notices';
import { RecoveryNotices } from '../history/recovery-notices';
import { useOpenDetail } from '../layout/use-open-detail';
import { ConversationActionsSheet } from './conversation-actions';
import { WorkspaceSection } from './workspace-section';

const matches = (item: ConversationItem, query: string) => (item.title ?? '').toLowerCase().includes(query);

/** One backend's workspaces with their conversations. */
function BackendConversations({ profile, showHeader, query, pins, seen, selected, onOpen, onActions }: {
  profile: BackendProfile;
  showHeader: boolean;
  query: string;
  pins: ReadonlySet<string>;
  seen: Record<string, number>;
  selected: string | null;
  onOpen: (item: ConversationItem) => void;
  onActions: (item: ConversationItem) => void;
}) {
  const t = useT();
  const data = useBackendConversations(profile.id);
  const link = useLinkStatus(profile.id);
  const sections = orderedWorkspaces(data)
    .map((workspace) => ({ workspace, conversations: workspaceConversations(data, workspace.id, pins).filter((item) => !query || matches(item, query)) }))
    .filter((section) => section.conversations.length > 0);
  return (
    <View className="gap-4">
      {showHeader ? (
        <View className="flex-row items-center gap-2">
          <View className="size-2.5 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />
          <Typography.Heading type="h6" className="flex-1">{profile.name}</Typography.Heading>
          <ConnectionChip profile={profile} />
        </View>
      ) : null}
      {!isPaired(profile) || link.phase === 'error' ? (
        <Button size="sm" variant="secondary" className="self-start" onPress={() => router.push({ pathname: '/backends/[id]', params: { id: profile.id } })}>
          {isPaired(profile) ? t('pair.repair') : t('backends.pair')}
        </Button>
      ) : null}
      {data.loading && !data.loadedAt ? <Spinner size="sm" /> : null}
      {sections.map(({ workspace, conversations }) => (
        <WorkspaceSection
          key={workspace.id}
          workspace={workspace}
          conversations={conversations}
          pins={pins}
          seen={seen}
          selected={selected}
          onOpen={onOpen}
          onLongPress={onActions}
        />
      ))}
      {data.loadedAt && !sections.length ? (
        <Description>{query ? t('conversations.noMatches', { query }) : t('conversations.empty')}</Description>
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
  const seen = useSeen();
  const pinSet = useMemo(() => new Set(pins), [pins]);
  const selected = useSelectedConversation();
  const openDetail = useOpenDetail();
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [actionsFor, setActionsFor] = useState<ConversationItem | null>(null);

  const refresh = async () => {
    setRefreshing(true);
    for (const profile of profiles) if (links.link(profile.id)?.status.get().phase !== 'open') links.retry(profile.id);
    await Promise.all(profiles.map((profile) => conversationList.refresh(profile.id)));
    setRefreshing(false);
  };
  const open = (item: ConversationItem) => openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: item.backendId, conversationId: item.id } });
  // Deleting the conversation the detail pane shows leaves it.
  const deleted = actionsFor && conversationKey(actionsFor.backendId, actionsFor.id) === selected ? () => router.dismissTo('/') : undefined;

  return (
    <>
      <ScrollView
        // The sidebar sits below its own bar, not under the transparent native header.
        contentInsetAdjustmentBehavior={inSidebar ? 'never' : 'automatic'}
        className="flex-1 bg-background"
        contentContainerClassName={inSidebar ? 'gap-5 px-3 pb-6 pt-1' : 'gap-5 p-4 pb-28'}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void refresh(); }} />}
      >
        <SearchField value={query} onChange={setQuery}>
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder={t('sidebar.searchPlaceholder')} />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
        <GrantNotices profiles={profiles} />
        <RecoveryNotices profiles={profiles} />
        {profiles.map((profile) => (
          <BackendConversations
            key={profile.id}
            profile={profile}
            showHeader={profiles.length > 1}
            query={query.trim().toLowerCase()}
            pins={pinSet}
            seen={seen}
            selected={selected}
            onOpen={open}
            onActions={setActionsFor}
          />
        ))}
        {__DEV__ ? (
          <Button variant="ghost" onPress={() => router.push('/dev/diagnostics')}>{t('diagnostics.title')}</Button>
        ) : null}
      </ScrollView>
      <ConversationActionsSheet item={actionsFor} onClose={() => setActionsFor(null)} onDeleted={deleted} />
    </>
  );
}
