import { cachedDeviceIdentity } from '../../../session/deviceIdentity';
import { isSshLoginPending } from '@todex/protocol/ssh';
import type { ProviderKind } from '@todex/protocol/v2';
import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, View, useWindowDimensions, type NativeScrollEvent, type ScrollViewInstance, type NativeSyntheticEvent } from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { SafeAreaView } from '../../../components/safe-area-view';
import { ChatComposer } from '../../../components/chat/chat-composer';
import { PlanBar } from '../../../components/chat/plan-bar';
import { QueueCard } from '../../../components/chat/queue-card';
import { CompactionStatus } from '../../../components/chat/compaction-status';
import { GoalBar } from '../../../components/chat/goal-bar';
import { ConversationActionsSheet } from '../../../components/conversations/conversation-actions';
import { LockedHistoryNotice } from '../../../components/history/locked-history-notice';
import { GitSheet } from '../../../components/git/git-sheet';
import { iconSource } from '../../../components/icon';
import { Notice } from '../../../components/notice';
import { AgentBrowserLiveView } from '../../../components/agent-desktop/agent-browser-live-view';
import { ComputerLiveView } from '../../../components/agent-desktop/computer-live-view';
import { PermissionCard } from '../../../components/chat/permission-card';
import { ScheduleBar } from '../../../components/schedule/schedule-bar';
import { SshLoginCards } from '../../../components/chat/ssh-login-card';
import { TimelineItem, type ForkHandler, type ForkScope, type HydrateRanges } from '../../../components/chat/timeline-item';
import { useOpenDetail } from '../../../components/layout/use-open-detail';
import { useNotify } from '../../../components/notify';
import { useWideLayout } from '../../../components/layout/use-wide-layout';
import { WorkbenchColumn, WorkbenchSheet, useWorkbenchOpen } from '../../../components/workbench/workbench-column';
import { useRevealNewRuns, type WorkbenchTarget } from '../../../components/workbench/workbench-panel';
import { useT } from '../../../i18n';
import { conversationActions, conversationList, historyCache, historyKeys, kanbanTasks, modelCatalog, sshLogins, usageLog } from '../../../session';
import { ChatSession, type ChatTarget, type QueueEdit } from '../../../session/chat';
import { createChatItemsBuilder, firstFrameRows } from '../../../session/chatItems';
import { perfMark, perfTime } from '../../../dev/jsBlockProbe';
import { newDraftTarget } from '../../../session/composerDrafts';
import { NONE_WORKSPACE_ID, type BackendConversations } from '../../../session/conversations';
import { links } from '../../../session/links';
import { useLiveViewPlacements } from '../../../session/preferences';
import { conversationKey } from '../../../session/conversations';
import { resolveSmartStage, SMART_WORK_MODE_PROVIDER, smartWorkMode } from '../../../session/smartWorkMode';
import { useStore } from '../../../session/store';
import { useBackend } from '../../../session/useBackends';
import { useLinkStatus } from '../../../session/useLinks';
import { useWantTitles } from '../../../session/useConversations';
import { WORKBENCH_MIN_WIDTH, fitWorkbenchWidth, workbenchLayout } from '../../../session/workbenchLayout';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../../../components/spinner';
import { Text } from '../../../components/text';

const NEW = 'new';

/**
 * The inverted list sits inside a keyboard-avoiding column, so it cannot take the
 * automatic inset under SDK 58's transparent iOS header: keep the header opaque
 * (the navigation theme gives it the screen's background).
 */
const OPAQUE_HEADER = { headerTransparent: false, headerShadowVisible: false } as const;

/** How far (pt) above the newest rows a plan review folds, and how close it unfolds again. */
const PLAN_FOLD_OFFSET = 160;
const PLAN_UNFOLD_OFFSET = 40;

/** Memoized: the screen above renders whenever its list entry moves (every frame of a running turn), the chat only when its props change. */
const Chat = memo(function Chat({ backendId, target, title, provider: initialProvider, workspacePath, workspaceName }: {
  backendId: string;
  target: ChatTarget;
  title: string;
  provider: ProviderKind;
  workspacePath: string;
  workspaceName: string;
}) {
  const t = useT();
  const profile = useBackend(backendId);
  const [session] = useState(() => new ChatSession(backendId, target, {
    links,
    decryptor: (id) => historyKeys.decryptor(id),
    ...(historyCache ? { cache: historyCache } : {}),
    encrypted: (id) => historyKeys.view(id).state?.mode === 'e2e',
    onUnlocked: (listener) => historyKeys.onUnlocked(listener),
    onCreated: (id, manifest, title) => {
      smartWorkMode.adoptDraft(id, newDraftTarget(target.workspaceId), manifest.id, manifest.lastSequence, manifest.ephemeral === true);
      conversationList.upsert(id, manifest);
      // The backend seals the title: show the one asked for until this device reads it.
      if (title) conversationList.rememberTitle(id, manifest.id, title);
      router.setParams({ conversationId: manifest.id });
    },
    untitled: (id, conversationId) => conversationList.find(id, conversationId)?.title === '',
    onTitled: (id, manifest, title) => {
      conversationList.upsert(id, manifest);
      conversationList.rememberTitle(id, manifest.id, title);
    },
    onPlanHandoff: (id, conversationId, sequence, live) => {
      const ephemeral = conversationList.find(id, conversationId)?.ephemeral ?? false;
      smartWorkMode.applyPlanHandoff(id, conversationId, sequence, live, ephemeral);
    },
  }));
  const state = useStore(session.state);
  const link = useLinkStatus(backendId);
  const [provider, setProvider] = useState(initialProvider);
  const [menuOpen, setMenuOpen] = useState(false);
  // Only what the header and the actions sheet show, so other conversations' changes leave the chat alone.
  const listItem = (all: Record<string, BackendConversations>) => all[backendId]?.conversations.find((entry) => entry.id === state.conversationId);
  const listed = useStore(conversationList.byBackend, (all) => listItem(all) !== undefined);
  const listTitle = useStore(conversationList.byBackend, (all) => listItem(all)?.title);
  useWantTitles(backendId, state.conversationId ? [state.conversationId] : []);
  const menuItem = useStore(conversationList.byBackend, (all) => (menuOpen ? listItem(all) ?? null : null));
  // The schedule as the list reports it; a change made here refreshes the list, since no event announces one.
  const scheduleKey = useStore(conversationList.byBackend, (all) => {
    const schedule = listItem(all)?.manifest.schedule;
    return schedule ? `${schedule.at}|${schedule.interrupted === true ? 1 : 0}` : '';
  });
  const timeZoneName = useStore(kanbanTasks.sync, (all) => all[backendId]?.timeZone?.name);
  const deviceId = useMemo(() => (profile ? cachedDeviceIdentity(profile.deviceSecret)?.deviceId : undefined), [profile]);
  const { wide } = useWideLayout();
  const { height: windowHeight } = useWindowDimensions();
  const livePlacements = useLiveViewPlacements();
  const [rowWidth, setRowWidth] = useState(0);
  // The height the messages, cards and composer share: under the header and above the keyboard.
  const [chatHeight, setChatHeight] = useState(0);
  // The cards above the composer take at most 40% of it, so on a small phone (an iPhone 13 mini with
  // the keyboard and its candidate bar up) the newest messages and the composer stay on screen.
  const cardsMaxHeight = (chatHeight || windowHeight) * 0.4;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const workbenchOpen = useWorkbenchOpen(rowWidth);
  // Beside the chat only when both fit (an iPad in portrait with the sidebar open does not): else over it.
  const besideChat = wide && fitWorkbenchWidth(WORKBENCH_MIN_WIDTH, rowWidth) > 0;

  useEffect(() => {
    session.open();
    return () => session.close();
  }, [session]);
  // Measurement builds log how long the first rows took (dev/jsBlockProbe.ts).
  const [openedAt] = useState(() => performance.now());
  const firstRows = Boolean(state.runtime?.timeline.length);
  useEffect(() => {
    if (firstRows) perfMark('chat first rows', openedAt);
  }, [firstRows, openedAt]);
  useEffect(() => {
    void modelCatalog.refresh(backendId, provider, workspacePath);
  }, [backendId, provider, workspacePath]);

  useEffect(() => {
    const [at, interrupted] = scheduleKey.split('|');
    session.syncSchedule(at ? { at, ...(interrupted === '1' ? { interrupted: true } : {}) } : null);
  }, [session, scheduleKey]);
  const afterSchedule = useCallback((done: boolean) => {
    if (done) void conversationList.refresh(backendId);
    return done;
  }, [backendId]);

  const runtime = state.runtime;
  // The workbench belongs to a conversation: a draft gets one once its first message creates it.
  const workbench = useMemo<WorkbenchTarget | null>(() => (state.conversationId ? {
    backendId,
    conversationId: state.conversationId,
    workspaceId: target.workspaceId === NONE_WORKSPACE_ID ? '' : target.workspaceId,
    workspacePath,
  } : null), [backendId, state.conversationId, target.workspaceId, workspacePath]);
  const revealWorkbench = useCallback(() => {
    if (besideChat) workbenchLayout.setCollapsed(false);
  }, [besideChat]);
  useRevealNewRuns(workbench, runtime ?? null, revealWorkbench);
  // Reading the conversation marks it read up to its latest event.
  useEffect(() => {
    if (state.conversationId && runtime?.appliedSequence) conversationList.markSeen(backendId, state.conversationId, runtime.appliedSequence);
  }, [backendId, state.conversationId, runtime?.appliedSequence]);

  // Logins the agent's SSH commands wait on: answered with a saved password, or asked for here.
  const sshExecs = runtime?.sshExecs;
  useEffect(() => {
    if (!state.conversationId || !sshExecs) return;
    const now = Date.now();
    sshLogins.sync(backendId, state.conversationId, sshExecs.flatMap((run) => (
      run.login && isSshLoginPending(run.login, now) ? [{ requestId: run.login.requestId, host: run.host }] : []
    )));
  }, [backendId, state.conversationId, sshExecs]);
  const loginWaiting = useStore(sshLogins.prompts, (all) => all.some((prompt) => prompt.backendId === backendId && prompt.conversationId === state.conversationId));

  // A smart conversation's plan review says what approving switches to.
  const smartConfig = useStore(smartWorkMode.config);
  const smartPhase = useStore(smartWorkMode.conversations, (all) => (state.conversationId ? all[conversationKey(backendId, state.conversationId)]?.phase : undefined));
  useStore(modelCatalog.live);
  // Scrolling up through the plan folds its review to one line; back at the newest rows it unfolds.
  const [planFolded, setPlanFolded] = useState(false);
  const scrolledAway = useRef(false);
  const trackScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Inverted: the offset is the distance from the newest rows.
    const y = event.nativeEvent.contentOffset.y;
    const away = y > (scrolledAway.current ? PLAN_UNFOLD_OFFSET : PLAN_FOLD_OFFSET);
    if (away === scrolledAway.current) return;
    scrolledAway.current = away;
    setPlanFolded(away);
  }, []);
  const unfoldPlan = useCallback(() => setPlanFolded(false), []);
  // The cards scroll once they outgrow their share: a new request or login, at the bottom, scrolls into view.
  const cardsRef = useRef<ScrollViewInstance>(null);
  const requestKey = `${runtime?.pendingPermissions.map((permission) => permission.id).join('|') ?? ''}|${loginWaiting ? 1 : 0}`;
  const shownRequests = useRef('');
  const revealRequests = useCallback(() => {
    if (requestKey === shownRequests.current) return;
    shownRequests.current = requestKey;
    cardsRef.current?.scrollToEnd({ animated: false });
  }, [requestKey]);
  let planHint: string | undefined;
  if (provider === SMART_WORK_MODE_PROVIDER && smartPhase === 'plan') {
    const models = modelCatalog.models(backendId, provider);
    const stage = resolveSmartStage(smartConfig.execute, models);
    planHint = t('runStatus.planReviewSmartHint', { model: models.find((model) => model.id === stage.model)?.displayName || stage.model });
  }

  // Token usage feeds the home page's counts (private conversations are not recorded).
  const usageRecords = runtime?.usageRecords;
  const privateConversation = useStore(conversationList.byBackend, (all) => listItem(all)?.ephemeral === true);
  useEffect(() => {
    if (state.conversationId && usageRecords) usageLog.record(backendId, state.conversationId, usageRecords, privateConversation);
  }, [backendId, state.conversationId, usageRecords, privateConversation]);

  // Rows an update did not touch keep their objects, so only those it did re-render.
  const [buildItems] = useState(createChatItemsBuilder);
  const items = useMemo(() => (runtime ? perfTime('chat items', () => buildItems(runtime, { hasEarlier: state.hasEarlier })) : []), [buildItems, runtime, state.hasEarlier]);
  // Fixed once the first rows arrive: the list reads it when it mounts.
  const [initialRows, setInitialRows] = useState(0);
  if (!initialRows && items.length) setInitialRows(firstFrameRows(items));
  const loadEarlier = useCallback(() => { void session.loadEarlier(); }, [session]);
  const hydrate = useCallback<HydrateRanges>((ranges) => session.hydrate(ranges), [session]);
  const editQueue = useCallback((edit: QueueEdit, itemId?: string) => session.editQueue(edit, itemId), [session]);
  const capabilities = link.providers.find((item) => item.id === provider)?.capabilities;
  const canPauseQueue = capabilities?.backendQueueControl === true;
  const canRetry = capabilities?.controlActions?.includes('retry') === true && !state.readOnly;
  const retry = useCallback(() => { void session.retry(); }, [session]);
  const canStopBackground = capabilities?.backgroundTaskStop === true && !state.readOnly;
  const stopBackground = useCallback(() => session.stopBackgroundTasks(), [session]);
  const changeGoal = useCallback((action: 'pause' | 'resume' | 'clear') => session.goal(action), [session]);
  // Forks from a reply (the desktop's `AgentMessageActions`); private and read-only conversations cannot fork.
  const forkScope: ForkScope = state.readOnly || privateConversation || !capabilities?.controlActions?.includes('fork') ? 'none'
    : capabilities.controlActions.includes('forkAt') ? 'all' : 'latest';
  const openDetail = useOpenDetail();
  const notify = useNotify();
  const fork = useCallback<ForkHandler>((throughTurnId) => {
    const item = conversationList.find(backendId, session.state.get().conversationId);
    if (!item) return;
    conversationActions.fork(item, throughTurnId).then(
      (id) => openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: id } }),
      (error: unknown) => notify({ status: 'danger', title: error instanceof Error ? error.message : t('sess.forkFailed') }),
    );
  }, [backendId, session, openDetail, notify, t]);
  // The backend compacts a private conversation only for Pi (the desktop's `/compact` rules).
  const canCompact = capabilities?.controlActions?.includes('compact') === true && !(privateConversation && provider !== 'pi');
  const running = runtime?.status === 'running' || runtime?.status === 'waitingPermission';
  const hasWorkbench = workbench !== null;
  // A new options object makes the navigator set them (and render the header) again: only when they change.
  const screenOptions = useMemo(() => ({
    ...OPAQUE_HEADER,
    title: listTitle || title,
    headerRight: listed ? () => (
      <View className="flex-row items-center">
        {hasWorkbench ? (
          <Button size="icon" variant="ghost" accessibilityLabel={besideChat && workbenchOpen ? t('app.closeAside') : t('app.openAside')} onPress={() => (besideChat ? workbenchLayout.setCollapsed(workbenchOpen) : setSheetOpen(true))} icon={iconSource('albums-outline')} />
        ) : null}
        {workspacePath ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('app.githubActions')} onPress={() => setGitOpen(true)} icon={iconSource('git-branch-outline')} />
        ) : null}
        <Button size="icon" variant="ghost" accessibilityLabel={t('conversations.actions')} onPress={() => setMenuOpen(true)} icon={iconSource('ellipsis-horizontal')} />
      </View>
    ) : undefined,
  }), [listTitle, title, listed, hasWorkbench, besideChat, workbenchOpen, workspacePath, t]);
  // A draft's agent can change until its conversation is created.
  const switchProvider = target.kind === 'draft' && !state.conversationId
    ? (next: ProviderKind) => { if (session.switchDraftProvider(next)) setProvider(next); }
    : undefined;

  return (
    <View className="flex-1 flex-row bg-background" onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}>
      <SafeAreaView edges={['bottom']} className="flex-1 bg-background">
        <Stack.Screen options={screenOptions} />
        {/* automaticOffset measures the column in its window: the header's height differs by device (Android's status bar most of all), and a fixed offset left the composer partly under the keyboard. */}
        <KeyboardAvoidingView behavior="padding" className="flex-1" automaticOffset>
          {/* The avoiding view pads itself above the keyboard: this child's height is what is left. */}
          <View className="flex-1" onLayout={(event) => setChatHeight(event.nativeEvent.layout.height)}>
            {state.opening && !items.length ? (
              <View className="flex-1 items-center justify-center gap-3">
                <Spinner />
                {link.phase !== 'open' ? <Text className="text-muted">{t('conversations.notConnected')}</Text> : null}
              </View>
            ) : (
              <FlatList
                inverted
                className="flex-1"
                contentContainerClassName="gap-4 px-4 py-4"
                data={items}
                keyExtractor={(item) => item.id}
                renderItem={({ item }) => (
                  // Only the "load earlier" row reads the loading flag, so toggling it leaves the other (memoized) items alone.
                  <TimelineItem item={item} backendId={backendId} provider={provider} loadingEarlier={item.type === 'loadEarlier' && state.loadingEarlier} onLoadEarlier={loadEarlier} onHydrate={hydrate} onRetry={canRetry ? retry : undefined} onStopBackground={canStopBackground ? stopBackground : undefined} forkScope={forkScope} onFork={fork} />
                )}
                // A long history mounts a screenful at a time and keeps two screens either side.
                initialNumToRender={initialRows || 10}
                maxToRenderPerBatch={4}
                windowSize={5}
                // No transform of its own: the list turns its empty component back upright (both axes on Android), and a style here would replace that.
                ListEmptyComponent={(
                  <View className="flex-1 items-center justify-center py-10">
                    <Text className="text-muted">{t('chat.emptyHint')}</Text>
                  </View>
                )}
                keyboardShouldPersistTaps="handled"
                // Inverted: the list's end is the top, so scrolling up to it loads the previous task (the button stays for taps).
                onEndReached={state.hasEarlier && !state.loadingEarlier ? () => { void session.loadEarlier(); } : undefined}
                onEndReachedThreshold={0.2}
                onScroll={trackScroll}
                scrollEventThrottle={100}
              />
            )}
            <ScrollView ref={cardsRef} style={{ flexGrow: 0, maxHeight: cardsMaxHeight }} onContentSizeChange={revealRequests} contentContainerClassName="gap-2 px-3" keyboardShouldPersistTaps="handled">
              {runtime?.timeline.some((entry) => entry.detailLocked) ? <LockedHistoryNotice backendId={backendId} /> : null}
              {state.error ? <Notice status="danger" description={state.error} onClose={() => session.clearError()} closeLabel={t('common.close')} /> : null}
              {state.notice ? <Notice status="accent" title={state.notice.title} description={state.notice.description} onClose={() => session.clearNotice()} closeLabel={t('common.close')} /> : null}
              {state.readOnly ? <Notice status="warning" description={t('history.readOnlyPlaceholder')} /> : null}
              {runtime?.goal && !state.readOnly ? <GoalBar goal={runtime.goal} onChange={changeGoal} /> : null}
              {runtime?.plan ? <PlanBar key={runtime.plan.turnId} plan={runtime.plan} /> : null}
              {state.schedule ? (
                <ScheduleBar
                  schedule={state.schedule}
                  heldCount={runtime?.followUps.items.length ?? 0}
                  timeZoneName={timeZoneName}
                  onSendNow={() => session.sendScheduledNow().then(afterSchedule)}
                  onReschedule={(at) => session.reschedule(at).then(afterSchedule)}
                  onCancel={() => session.reschedule(null).then(afterSchedule)}
                />
              ) : null}
              {state.conversationId ? (
                <CompactionStatus
                  session={session}
                  automatic={provider === 'codex'}
                  onCompact={canCompact && !running ? () => { void session.compact('', privateConversation); } : undefined}
                />
              ) : null}
              {runtime?.followUps.items.length ? (
                <QueueCard queue={runtime.followUps} running={running} canPause={canPauseQueue} scheduled={state.schedule !== null} onEdit={editQueue} />
              ) : null}
              {/* Live views this device shows above the composer (Settings → Agent desktop tools); else they are workbench tabs. */}
              {state.conversationId && livePlacements.browser === 'composer' ? (
                <AgentBrowserLiveView variant="card" backendId={backendId} conversationId={state.conversationId} state={runtime?.desktopBrowser} />
              ) : null}
              {state.conversationId && livePlacements.computer === 'composer' ? (
                <ComputerLiveView variant="card" backendId={backendId} conversationId={state.conversationId} state={runtime?.desktopComputer} />
              ) : null}
              {runtime?.pendingPermissions.length || loginWaiting ? (
                <>
                  <SshLoginCards backendId={backendId} conversationId={state.conversationId} conversationTitle={listTitle || title} />
                  {runtime?.pendingPermissions.map((permission) => (
                    <PermissionCard
                      key={permission.id}
                      conversationId={state.conversationId}
                      permission={permission}
                      deviceId={deviceId}
                      planHint={planHint}
                      folded={planFolded}
                      onUnfold={unfoldPlan}
                      onRespond={(selection, data) => session.respond(permission, selection, data)}
                    />
                  ))}
                </>
              ) : null}
            </ScrollView>
            {!state.readOnly ? (
              <ChatComposer
                session={session}
                backendId={backendId}
                provider={provider}
                workspacePath={workspacePath}
                workspaceId={target.workspaceId}
                onProviderChange={switchProvider}
                running={running}
                disabled={state.opening}
              />
            ) : null}
          </View>
        </KeyboardAvoidingView>
        <ConversationActionsSheet item={menuItem} onClose={() => setMenuOpen(false)} onDeleted={() => router.dismissTo('/')} onRetry={canRetry && !running && runtime?.timeline.some((entry) => entry.kind === 'outgoing') ? retry : undefined} />
      </SafeAreaView>
      {workbench && besideChat ? <WorkbenchColumn target={workbench} runtime={runtime ?? null} available={rowWidth} /> : null}
      {workspacePath ? (
        <GitSheet
          visible={gitOpen}
          onClose={() => setGitOpen(false)}
          backendId={backendId}
          workspacePath={workspacePath}
          workspaceName={workspaceName}
          provider={provider}
          conversationTitle={listTitle || title}
          session={session}
          running={running}
        />
      ) : null}
      {workbench && !besideChat ? <WorkbenchSheet target={workbench} runtime={runtime ?? null} visible={sheetOpen} onClose={() => setSheetOpen(false)} /> : null}
    </View>
  );
});

/** A conversation, or a new one (`new`) that is created on its first message. */
export default function ConversationScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ backendId: string; conversationId: string; workspaceId?: string; provider?: string }>();
  // The target is fixed when the screen opens: a draft that becomes a
  // conversation keeps its session while the route id updates.
  const [initial] = useState(() => ({ conversationId: params.conversationId, workspaceId: params.workspaceId, provider: params.provider }));
  // This conversation and its workspace only: other entries' changes do not render the screen.
  const item = useStore(conversationList.byBackend, (all) => all[params.backendId]?.conversations.find((entry) => entry.id === params.conversationId));
  const loaded = useStore(conversationList.byBackend, (all) => (all[params.backendId]?.loadedAt ?? 0) > 0);
  const [target, setTarget] = useState<{ target: ChatTarget; provider: ProviderKind; workspacePath: string } | null>(null);

  const workspaceId = item?.workspaceId ?? initial.workspaceId ?? NONE_WORKSPACE_ID;
  const workspace = useStore(conversationList.byBackend, (all) => all[params.backendId]?.workspaces.find((entry) => entry.id === workspaceId));
  // A draft's agent must be one this backend offers (the route param is only text).
  const draftProvider = useStore(links.statuses, (statuses) => statuses[params.backendId]?.providers.find((entry) => entry.id === initial.provider)?.id);
  if (!target) {
    if (initial.conversationId === NEW && draftProvider) {
      const workspaceId = initial.workspaceId ?? NONE_WORKSPACE_ID;
      const scratch = workspaceId === NONE_WORKSPACE_ID;
      setTarget({
        target: { kind: 'draft', workspaceId, workspacePath: workspace?.path ?? '', scratch, provider: draftProvider },
        provider: draftProvider,
        workspacePath: workspace?.path ?? '',
      });
    } else if (item) {
      setTarget({
        target: {
          kind: 'conversation', conversationId: item.id, workspaceId: item.workspaceId, lastSequence: item.lastSequence,
          running: item.status === 'running' || item.status === 'waiting_permission', readOnly: item.legacyPlaintext,
          provider: item.manifest.provider,
        },
        provider: item.manifest.provider,
        workspacePath: item.manifest.workspace,
      });
    } else if (loaded) {
      return <Redirect href="/" />;
    }
  }

  if (!target) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        {/* Without a title the header falls back to the route name. */}
        <Stack.Screen options={{ ...OPAQUE_HEADER, title: '' }} />
        <Spinner />
      </View>
    );
  }
  const title = item?.title || (item ? t('chat.untitledConversation') : t('chat.newConversation'));
  return <Chat backendId={params.backendId} target={target.target} title={title} provider={target.provider} workspacePath={target.workspacePath} workspaceName={workspace?.name ?? ''} />;
}
