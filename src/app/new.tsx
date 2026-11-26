import { providerDisplayName } from '@todex/protocol/v2';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ProviderIcon } from '../components/conversations/sidebar-icons';
import { Icon } from '../components/icon';
import { useOpenDetail } from '../components/layout/use-open-detail';
import { useWideLayout } from '../components/layout/use-wide-layout';
import { ListGroup, ListGroupItem } from '../components/list-group';
import { Notice } from '../components/notice';
import { SelectMenu } from '../components/settings/select-menu';
import { useThemeColors } from '../components/use-theme-colors';
import { useT } from '../i18n';
import { conversationList } from '../session';
import { isPaired } from '../session/backends';
import { NONE_WORKSPACE_ID, orderedWorkspaces } from '../session/conversations';
import { lastTarget } from '../session/lastTarget';
import { links } from '../session/links';
import { newConversationAgent } from '../session/models';
import { createPrivateConversation, privateDefaultProvider, providerPrivateMode } from '../session/privateConversations';
import { useStore } from '../session/store';
import { useBackends } from '../session/useBackends';
import { useBackendConversations } from '../session/useConversations';
import { Button } from '../components/beui/beui/components/button';
import { Text } from '../components/text';

/**
 * A new conversation, from the home list's entries. The desktop starts one
 * in its active workspace; the phone has none, so it asks for the backend,
 * workspace ("None" first) and agent, starting from the last choice. A new
 * one opens as a draft (a scheduled send starts from its composer's timer).
 * A private one (the desktop's `PrivateConversationDialog`) needs a real
 * workspace and an agent that can hold one, and is created at once so its
 * attachments can go to its private folder.
 */
export default function NewConversationScreen() {
  const t = useT();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const isPrivate = mode === 'private';
  const openDetail = useOpenDetail();
  const { wide } = useWideLayout();
  const { profiles } = useBackends();
  const paired = useMemo(() => profiles.filter((profile) => isPaired(profile) && !profile.disabled), [profiles]);
  const last = useStore(lastTarget.target);
  useEffect(() => { void lastTarget.hydrate(); }, []);
  const [picked, setPicked] = useState<{ backendId: string; workspaceId: string } | null>(null);
  const backendId = paired.find((profile) => profile.id === (picked?.backendId ?? last?.backendId))?.id ?? paired[0]?.id ?? '';
  const data = useBackendConversations(backendId);
  // Private conversations cannot start in "None".
  const workspaces = useMemo(() => orderedWorkspaces(data).filter((item) => !isPrivate || item.id !== NONE_WORKSPACE_ID), [data, isPrivate]);
  const wantedWorkspace = picked?.backendId === backendId ? picked.workspaceId : last?.backendId === backendId ? last.workspaceId : NONE_WORKSPACE_ID;
  const workspaceId = workspaces.some((item) => item.id === wantedWorkspace) ? wantedWorkspace : isPrivate ? '' : NONE_WORKSPACE_ID;
  const providers = useStore(links.statuses, (all) => all[backendId]?.providers);
  const usable = useMemo(() => (providers ?? []).filter((item) => item.available), [providers]);
  const suggested = newConversationAgent({ providers: usable, conversations: data.conversations, activeConversationId: null, workspaceId });
  const [agent, setAgent] = useState<string | null>(null);
  // A private conversation offers every agent, those that cannot hold one greyed out.
  const provider = isPrivate
    ? usable.find((item) => item.id === agent && providerPrivateMode(item))?.id ?? privateDefaultProvider(usable, suggested ?? undefined)
    : usable.find((item) => item.id === agent)?.id ?? suggested;
  const privateMode = isPrivate ? providerPrivateMode(usable.find((item) => item.id === provider)) : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [iconColor] = useThemeColors(['foreground']);

  const open = (conversationId: string, extra: Record<string, string> = {}) => {
    const href = { pathname: '/c/[backendId]/[conversationId]' as const, params: { backendId, conversationId, ...extra } };
    // On a phone this screen gives way to the conversation; beside the sidebar the detail pane takes it.
    if (wide) openDetail(href);
    else router.replace(href);
  };

  const confirm = async () => {
    if (!provider || busy) return;
    lastTarget.remember({ backendId, workspaceId });
    if (!isPrivate) {
      open('new', { workspaceId, provider });
      return;
    }
    const link = links.link(backendId);
    const api = link?.api();
    if (!link || !api) return;
    setBusy(true);
    setError('');
    try {
      const workspace = workspaces.find((item) => item.id === workspaceId);
      if (!workspace) return;
      const manifest = await createPrivateConversation(api, { provider, workspace: workspace.path });
      conversationList.upsert(backendId, manifest);
      open(manifest.id);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: isPrivate ? t('private.createTitle') : t('sidebar.newConversation') }} />
      <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        {isPrivate ? <Notice description={t('private.notice')} /> : null}
        {!paired.length ? <Notice status="warning" description={t('conversations.notConnected')} /> : null}
        {paired.length > 1 ? (
          <SelectMenu
            label={t('settings.backendConnections')}
            value={backendId}
            options={paired.map((profile) => ({ id: profile.id, label: profile.name }))}
            onChange={(id) => setPicked({ backendId: id, workspaceId: NONE_WORKSPACE_ID })}
          />
        ) : null}
        <View className="gap-2">
          <Text size="sm" className="font-medium text-muted">{t('sidebar.workspaces')}</Text>
          <ListGroup>
            {workspaces.map((workspace) => (
              <ListGroupItem
                truncate
                key={workspace.id}
                onPress={() => setPicked({ backendId, workspaceId: workspace.id })}
                prefix={<Icon name={workspace.id === NONE_WORKSPACE_ID ? 'chatbubbles-outline' : 'folder-outline'} size={18} className="text-muted" />}
                title={workspace.id === NONE_WORKSPACE_ID ? t('sidebar.noWorkspace') : workspace.name}
                description={workspace.id === NONE_WORKSPACE_ID ? undefined : workspace.path}
                suffix={workspace.id === workspaceId ? <Icon name="checkmark" size={18} className="text-primary" /> : undefined}
              />
            ))}
            <ListGroupItem
              onPress={() => router.push({ pathname: '/workspaces/edit', params: { backendId } })}
              prefix={<Icon name="add" size={18} className="text-muted" />}
              title={t('sidebar.newWorkspace')}
            />
          </ListGroup>
        </View>
        <View className="gap-2">
          <Text size="sm" className="font-medium text-muted">{t('schedule.agent')}</Text>
          {usable.length ? (
            <View className="flex-row flex-wrap gap-2">
              {usable.map((item) => (
                <Pressable
                  key={item.id}
                  accessibilityRole="radio"
                  onPress={() => setAgent(item.id)}
                  disabled={isPrivate && !providerPrivateMode(item)}
                  accessibilityState={{ checked: item.id === provider, disabled: isPrivate && !providerPrivateMode(item) }}
                  accessibilityHint={isPrivate && !providerPrivateMode(item) ? t('private.agentUnsupported') : undefined}
                  className={`flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 ${item.id === provider ? 'border-primary bg-surface' : 'border-border'} ${isPrivate && !providerPrivateMode(item) ? 'opacity-40' : ''}`}
                >
                  <ProviderIcon provider={item.id} color={iconColor} size={14} />
                  <Text size="sm">{item.displayName || providerDisplayName(item.id)}</Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <Notice status="warning" description={t('alert.noAgentHint')} />
          )}
          {isPrivate && usable.length ? (
            privateMode ? <Text size="xs" className="text-muted">{t(privateMode === 'native' ? 'private.modeNative' : 'private.modeScrubbed')}</Text>
              : <Notice status="warning" description={t('private.backendUnsupportedHint')} />
          ) : null}
        </View>
        {isPrivate && !workspaceId ? <Text size="sm" className="text-muted">{t('private.pickWorkspace')}</Text> : null}
        {error ? <Notice status="danger" description={error} /> : null}
        <Button
          onPress={() => { void confirm(); }}
          disabled={!provider || busy || (isPrivate && !workspaceId)}
          loading={busy}
        >
          {isPrivate ? t('private.confirm') : t('sidebar.newConversation')}
        </Button>
      </ScrollView>
    </>
  );
}
