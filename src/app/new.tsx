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
import { ScheduleTimePicker } from '../components/schedule/schedule-time-picker';
import { SelectMenu } from '../components/settings/select-menu';
import { Button, ButtonSpinner, ButtonText } from '../components/ui/button';
import { Text } from '../components/ui/text';
import { useThemeColors } from '../components/use-theme-colors';
import { useT } from '../i18n';
import { conversationList, kanbanTasks } from '../session';
import { isPaired } from '../session/backends';
import { NONE_WORKSPACE_ID, orderedWorkspaces } from '../session/conversations';
import { lastTarget } from '../session/lastTarget';
import { links } from '../session/links';
import { newConversationAgent } from '../session/models';
import { createScheduledConversation, defaultScheduleTime, scheduleTimeProblem, supportsScheduledConversations } from '../session/schedules';
import { useStore } from '../session/store';
import { useBackends } from '../session/useBackends';
import { useBackendConversations } from '../session/useConversations';

/**
 * A new conversation or a scheduled one, from the home list's entries. The
 * desktop starts either in its active workspace; the phone has none, so it
 * asks for the backend, workspace ("None" first) and agent, starting from
 * the last choice. A scheduled conversation also takes the send time (in the
 * backend's zone) and is created at once; a new one opens as a draft.
 */
export default function NewConversationScreen() {
  const t = useT();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const scheduled = mode === 'schedule';
  const openDetail = useOpenDetail();
  const { wide } = useWideLayout();
  const { profiles } = useBackends();
  const paired = useMemo(() => profiles.filter((profile) => isPaired(profile) && !profile.disabled), [profiles]);
  const last = useStore(lastTarget.target);
  useEffect(() => { void lastTarget.hydrate(); }, []);
  const [picked, setPicked] = useState<{ backendId: string; workspaceId: string } | null>(null);
  const backendId = paired.find((profile) => profile.id === (picked?.backendId ?? last?.backendId))?.id ?? paired[0]?.id ?? '';
  const data = useBackendConversations(backendId);
  const workspaces = useMemo(() => orderedWorkspaces(data), [data]);
  const wantedWorkspace = picked?.backendId === backendId ? picked.workspaceId : last?.backendId === backendId ? last.workspaceId : NONE_WORKSPACE_ID;
  const workspaceId = workspaces.some((item) => item.id === wantedWorkspace) ? wantedWorkspace : NONE_WORKSPACE_ID;
  const providers = useStore(links.statuses, (all) => all[backendId]?.providers);
  const usable = useMemo(
    () => (providers ?? []).filter((item) => item.available && (!scheduled || supportsScheduledConversations(providers ?? [], item.id))),
    [providers, scheduled],
  );
  const suggested = newConversationAgent({ providers: usable, conversations: data.conversations, activeConversationId: null, workspaceId });
  const [agent, setAgent] = useState<string | null>(null);
  const provider = usable.find((item) => item.id === agent)?.id ?? suggested;
  const [at, setAt] = useState(defaultScheduleTime);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const timeZone = useStore(kanbanTasks.sync, (all) => all[backendId]?.timeZone ?? null);
  const problem = scheduled ? scheduleTimeProblem(at) : null;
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
    if (!scheduled) {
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
      const { manifest } = await createScheduledConversation(api, (type, payload) => link.request(type, payload), {
        provider, at, workspace: workspaceId === NONE_WORKSPACE_ID ? undefined : workspace?.path,
      });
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
      <Stack.Screen options={{ title: scheduled ? t('schedule.createTitle') : t('sidebar.newConversation') }} />
      <ScrollView className="flex-1 bg-background-full" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        {scheduled ? <Text variant="body-2" tone="secondary" className="px-3">{t('schedule.hint')}</Text> : null}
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
          <Text variant="body-2" weight="medium" tone="secondary" className="px-3">{t('sidebar.workspaces')}</Text>
          <ListGroup>
            {workspaces.map((workspace) => (
              <ListGroupItem
                key={workspace.id}
                onPress={() => setPicked({ backendId, workspaceId: workspace.id })}
                prefix={<Icon name={workspace.id === NONE_WORKSPACE_ID ? 'chatbubbles-outline' : 'folder-outline'} size={18} className="text-foreground-icon-secondary" />}
                title={workspace.id === NONE_WORKSPACE_ID ? t('sidebar.noWorkspace') : workspace.name}
                description={workspace.id === NONE_WORKSPACE_ID ? undefined : workspace.path}
                suffix={workspace.id === workspaceId ? <Icon name="checkmark" size={18} className="text-accent-600" /> : undefined}
              />
            ))}
          </ListGroup>
        </View>
        <View className="gap-2">
          <Text variant="body-2" weight="medium" tone="secondary" className="px-3">{t('schedule.agent')}</Text>
          {usable.length ? (
            <View className="flex-row flex-wrap gap-2">
              {usable.map((item) => {
                const active = item.id === provider;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: active }}
                    onPress={() => setAgent(item.id)}
                    className={`flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 ${active ? 'border-accent-500 bg-accent-500/10' : 'border-border-button-default bg-background-primary-default'}`}
                  >
                    <ProviderIcon provider={item.id} color={iconColor} size={14} />
                    <Text variant="body-2" weight={active ? 'medium' : 'regular'} className={active ? 'text-accent-600' : 'text-text-primary'}>
                      {item.displayName || providerDisplayName(item.id)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : (
            <Notice status="warning" description={scheduled ? t('sess.scheduleNeedsUpgrade') : t('alert.noAgentHint')} />
          )}
        </View>
        {scheduled ? (
          <View className="gap-2">
            <Text variant="body-2" weight="medium" className="text-text-secondary">{t('schedule.at')}</Text>
            <ScheduleTimePicker value={at} onChange={setAt} timeZoneName={timeZone?.name} />
            <Text variant="caption-1" className="text-text-secondary">
              {timeZone ? t('kanban.scheduleZone', { zone: timeZone.name ?? `UTC${timeZone.offsetMinutes >= 0 ? '+' : ''}${timeZone.offsetMinutes / 60}` }) : t('kanban.scheduleZoneUnknown')}
            </Text>
            {problem ? <Text variant="body-2" className="text-destructive">{problem === 'past' ? t('kanban.schedulePast') : t('schedule.tooFar')}</Text> : null}
          </View>
        ) : null}
        {error ? <Notice status="danger" description={error} /> : null}
        <Button onPress={() => { void confirm(); }} isDisabled={!provider || busy || problem !== null}>
          {busy ? <ButtonSpinner /> : null}
          <ButtonText>{scheduled ? t('schedule.confirm') : t('sidebar.newConversation')}</ButtonText>
        </Button>
      </ScrollView>
    </>
  );
}
