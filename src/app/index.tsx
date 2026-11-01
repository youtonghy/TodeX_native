import { Redirect, Stack, router } from 'expo-router';
import { Button, Description, SearchField, Spinner, Typography } from 'heroui-native';
import { FAB } from 'heroui-native-pro/fab';
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { ConnectionChip } from '../components/backends/connection-chip';
import { ConversationActionsSheet } from '../components/conversations/conversation-actions';
import { WorkspaceSection } from '../components/conversations/workspace-section';
import { RecoveryNotices } from '../components/history/recovery-notices';
import { Icon } from '../components/icon';
import { useT } from '../i18n';
import { conversationList } from '../session';
import { backendLabelColor, isPaired, type BackendProfile } from '../session/backends';
import { orderedWorkspaces, workspaceConversations, type ConversationItem } from '../session/conversations';
import { links } from '../session/links';
import { useBackends } from '../session/useBackends';
import { useBackendConversations, usePins, useSeen } from '../session/useConversations';
import { useLinkStatus } from '../session/useLinks';

const matches = (item: ConversationItem, query: string) => (item.title ?? '').toLowerCase().includes(query);

/** One backend's workspaces with their conversations. */
function BackendConversations({ profile, showHeader, query, pins, seen, onActions }: {
  profile: BackendProfile;
  showHeader: boolean;
  query: string;
  pins: ReadonlySet<string>;
  seen: Record<string, number>;
  onActions: (item: ConversationItem) => void;
}) {
  const t = useT();
  const data = useBackendConversations(profile.id);
  const link = useLinkStatus(profile.id);
  const open = (item: ConversationItem) => router.push({ pathname: '/c/[backendId]/[conversationId]', params: { backendId: item.backendId, conversationId: item.id } });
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
        <WorkspaceSection key={workspace.id} workspace={workspace} conversations={conversations} pins={pins} seen={seen} onOpen={open} onLongPress={onActions} />
      ))}
      {data.loadedAt && !sections.length ? (
        <Description>{query ? t('conversations.noMatches', { query }) : t('conversations.empty')}</Description>
      ) : null}
    </View>
  );
}

/** Home: every backend's workspaces and conversations. */
export default function HomeScreen() {
  const t = useT();
  const { profiles } = useBackends();
  const pins = usePins();
  const seen = useSeen();
  const pinSet = useMemo(() => new Set(pins), [pins]);
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [actionsFor, setActionsFor] = useState<ConversationItem | null>(null);
  if (!profiles.length) return <Redirect href="/welcome" />;

  const refresh = async () => {
    setRefreshing(true);
    for (const profile of profiles) if (links.link(profile.id)?.status.get().phase !== 'open') links.retry(profile.id);
    await Promise.all(profiles.map((profile) => conversationList.refresh(profile.id)));
    setRefreshing(false);
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: t('app.name'),
          headerRight: () => (
            <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('settings.backendConnections')} onPress={() => router.push('/backends')}>
              <Icon name="server-outline" size={20} className="text-foreground" />
            </Button>
          ),
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1 bg-background"
        contentContainerClassName="gap-5 p-4 pb-28"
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
        <RecoveryNotices profiles={profiles} />
        {profiles.map((profile) => (
          <BackendConversations
            key={profile.id}
            profile={profile}
            showHeader={profiles.length > 1}
            query={query.trim().toLowerCase()}
            pins={pinSet}
            seen={seen}
            onActions={setActionsFor}
          />
        ))}
        {__DEV__ ? (
          <Button variant="ghost" onPress={() => router.push('/dev/diagnostics')}>{t('diagnostics.title')}</Button>
        ) : null}
      </ScrollView>
      <ConversationActionsSheet item={actionsFor} onClose={() => setActionsFor(null)} />
      <FAB className="absolute bottom-8 right-6">
        <FAB.Trigger accessibilityLabel={t('sidebar.newConversation')}>
          <Icon name="add" size={26} className="text-accent-foreground" />
        </FAB.Trigger>
        <FAB.Portal>
          <FAB.Overlay />
          <FAB.Content>
            <FAB.Item onPress={() => router.push('/new')}>
              <Icon name="chatbubble-ellipses-outline" size={16} className="text-foreground" />
              <FAB.ItemLabel>{t('sidebar.newConversation')}</FAB.ItemLabel>
            </FAB.Item>
            <FAB.Item onPress={() => router.push('/backends/add')}>
              <Icon name="server-outline" size={16} className="text-foreground" />
              <FAB.ItemLabel>{t('settings.addBackend')}</FAB.ItemLabel>
            </FAB.Item>
          </FAB.Content>
        </FAB.Portal>
      </FAB>
    </>
  );
}
