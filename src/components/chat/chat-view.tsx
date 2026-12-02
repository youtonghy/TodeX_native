import { cachedDeviceIdentity } from '../../session/deviceIdentity';
import { isSshLoginPending } from '@todex/protocol/ssh';
import type { PromptContentRef, ProviderKind } from '@todex/protocol/v2';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, ScrollView, View, useWindowDimensions, type NativeScrollEvent, type ScrollViewInstance, type NativeSyntheticEvent } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { ChatComposer } from './chat-composer';
import { PlanBar } from './plan-bar';
import { QueueCard } from './queue-card';
import { CompactionStatus } from './compaction-status';
import { GoalBar } from './goal-bar';
import { LockedHistoryNotice } from '../history/locked-history-notice';
import { Notice } from '../notice';
import { Dialog } from '../dialog';
import { iconSource } from '../icon';
import { AgentBrowserLiveView } from '../agent-desktop/agent-browser-live-view';
import { ComputerLiveView } from '../agent-desktop/computer-live-view';
import { PermissionCard } from './permission-card';
import { ScheduleBar } from '../schedule/schedule-bar';
import { SshLoginCards } from './ssh-login-card';
import { TimelineItem, type ChatItem, type ForkHandler, type ForkScope, type HydrateRanges } from './timeline-item';
import { useNotify } from '../notify';
import { useT } from '../../i18n';
import { conversationActions, conversationList, conversationWarmer, historyCache, historyKeys, kanbanTasks, modelCatalog, privateStorage, sshLogins, usageLog } from '../../session';
import { claudeRegionCapability, type ClaudeRegionBlock } from '../../session/claudeRegion';
import type { PrivateConversationStorage } from '../../session/privateStorage';
import { ChatSession, type ChatTarget, type QueueEdit } from '../../session/chat';
import { createChatItemsBuilder, firstFrameRows } from '../../session/chatItems';
import { perfMark, perfTime } from '../../dev/jsBlockProbe';
import { conversationKey, type BackendConversations } from '../../session/conversations';
import { links } from '../../session/links';
import { useLiveViewPlacements } from '../../session/preferences';
import { resolveSmartStage, SMART_WORK_MODE_PROVIDER, smartWorkMode } from '../../session/smartWorkMode';
import { useStore } from '../../session/store';
import { useBackend } from '../../session/useBackends';
import { useLinkStatus } from '../../session/useLinks';
import { Spinner } from '../spinner';
import { Text } from '../text';

/** How far (pt) above the newest rows a plan review folds, and how close it unfolds again. */
const PLAN_FOLD_OFFSET = 160;
const PLAN_UNFOLD_OFFSET = 40;
/** How far (pt) above the newest rows "jump to latest" shows, and how close it hides again. */
const JUMP_SHOW_OFFSET = 320;
const JUMP_HIDE_OFFSET = 120;

export type ChatSessionOptions = {
  /** What the draft's composer and Smart work mode state are kept under until the conversation exists. */
  draftKey: string;
  /** The draft's conversation was created. */
  onCreated?: (conversationId: string) => void;
  promptExtras?: (backendId: string, conversationId: string) => Promise<PromptContentRef[]>;
  onPromptAccepted?: (backendId: string, conversationId: string, extras: readonly PromptContentRef[]) => void;
};

/**
 * The chat session of one conversation (or draft), open while the caller is
 * mounted. `options` are taken once, when the session is created: mount the
 * caller again (a new `key`) for other ones.
 */
export function useChatSession(backendId: string, target: ChatTarget, options: ChatSessionOptions): ChatSession {
  const [session] = useState(() => new ChatSession(backendId, target, {
    links,
    decryptor: (id) => historyKeys.decryptor(id),
    ...(historyCache ? { cache: historyCache } : {}),
    encrypted: (id) => historyKeys.view(id).state?.mode === 'e2e',
    onUnlocked: (listener) => historyKeys.onUnlocked(listener),
    onCreated: (id, manifest, title) => {
      smartWorkMode.adoptDraft(id, options.draftKey, manifest.id, manifest.lastSequence, manifest.ephemeral === true);
      conversationList.upsert(id, manifest);
      // The backend seals the title: show the one asked for until this device reads it.
      if (title) conversationList.rememberTitle(id, manifest.id, title);
      options.onCreated?.(manifest.id);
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
    ...(options.promptExtras ? { promptExtras: options.promptExtras } : {}),
    ...(options.onPromptAccepted ? { onPromptAccepted: options.onPromptAccepted } : {}),
  }));
  useEffect(() => {
    session.open();
    return () => session.close();
  }, [session]);
  return session;
}

/** What the conversation's agent can do here, and whether it is working: shared by the chat and its screen's header. */
export function useChatControls(session: ChatSession, backendId: string, provider: ProviderKind) {
  const link = useLinkStatus(backendId);
  const status = useStore(session.state, (state) => state.runtime?.status);
  const readOnly = useStore(session.state, (state) => state.readOnly);
  const capabilities = link.providers.find((item) => item.id === provider)?.capabilities;
  const canRetry = capabilities?.controlActions?.includes('retry') === true && !readOnly;
  const retry = useCallback(() => { void session.retry(); }, [session]);
  const running = status === 'running' || status === 'waitingPermission';
  return { capabilities, canRetry, retry, running };
}

export type ChatViewProps = {
  session: ChatSession;
  backendId: string;
  target: ChatTarget;
  provider: ProviderKind;
  /** A draft's agent can change until its conversation exists. */
  onProviderChange?: (provider: ProviderKind) => void;
  workspacePath: string;
  /** The title shown while the list has none. */
  title: string;
  draftKey: string;
  /** On screen: reading it marks it read (a side chat in a hidden tab does not). */
  visible?: boolean;
  /** Shows a fork made from a reply; without it replies offer no fork. */
  onFork?: (conversationId: string) => void;
  /** Shows a private conversation the composer started; without it there is no private send. */
  onPrivateSent?: (conversationId: string) => void;
  /** Called before something here opens another page (the recovery key page). */
  onLeave?: () => void;
  /** Narrow (a side chat in the workbench): smaller gutters. */
  dense?: boolean;
};

/**
 * A conversation's messages, the cards above the composer and the composer,
 * kept above the keyboard. The conversation screen puts its header,
 * workbench and sheets around it; a side chat shows it in a workbench tab.
 * Memoized: its own store subscriptions render it, not its parent's.
 */
export const ChatView = memo(function ChatView({
  session, backendId, target, provider, onProviderChange, workspacePath, title, draftKey,
  visible = true, onFork, onPrivateSent, onLeave, dense = false,
}: ChatViewProps) {
  const t = useT();
  const profile = useBackend(backendId);
  const state = useStore(session.state);
  const link = useLinkStatus(backendId);
  const listItem = (all: Record<string, BackendConversations>) => all[backendId]?.conversations.find((entry) => entry.id === state.conversationId);
  const listTitle = useStore(conversationList.byBackend, (all) => listItem(all)?.title);
  // The schedule as the list reports it; a change made here refreshes the list, since no event announces one.
  const scheduleKey = useStore(conversationList.byBackend, (all) => {
    const schedule = listItem(all)?.manifest.schedule;
    return schedule ? `${schedule.at}|${schedule.interrupted === true ? 1 : 0}` : '';
  });
  const timeZoneName = useStore(kanbanTasks.sync, (all) => all[backendId]?.timeZone?.name);
  const deviceId = useMemo(() => (profile ? cachedDeviceIdentity(profile.deviceSecret)?.deviceId : undefined), [profile]);
  const { height: windowHeight } = useWindowDimensions();
  const livePlacements = useLiveViewPlacements();
  // The height the messages, cards and composer share: under the header and above the keyboard.
  const [chatHeight, setChatHeight] = useState(0);
  // The cards above the composer take at most 40% of it, so on a small phone (an iPhone 13 mini with
  // the keyboard and its candidate bar up) the newest messages and the composer stay on screen.
  const cardsMaxHeight = (chatHeight || windowHeight) * 0.4;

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
  // Reading the conversation marks it read up to its latest event.
  useEffect(() => {
    if (visible && state.conversationId && runtime?.appliedSequence) conversationList.markSeen(backendId, state.conversationId, runtime.appliedSequence);
  }, [backendId, visible, state.conversationId, runtime?.appliedSequence]);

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
  // Scrolled up away from the newest rows: a button jumps back (the desktop's "jump to latest").
  const [showJump, setShowJump] = useState(false);
  const jumpShown = useRef(false);
  const trackScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    // Inverted: the offset is the distance from the newest rows.
    const y = event.nativeEvent.contentOffset.y;
    const jump = y > (jumpShown.current ? JUMP_HIDE_OFFSET : JUMP_SHOW_OFFSET);
    if (jump !== jumpShown.current) {
      jumpShown.current = jump;
      setShowJump(jump);
    }
    const away = y > (scrolledAway.current ? PLAN_UNFOLD_OFFSET : PLAN_FOLD_OFFSET);
    if (away === scrolledAway.current) return;
    scrolledAway.current = away;
    setPlanFolded(away);
  }, []);
  const listRef = useRef<FlatList<ChatItem>>(null);
  const jumpToLatest = useCallback(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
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
  const archived = useStore(conversationList.byBackend, (all) => Boolean(listItem(all)?.manifest.archivedAt));

  // A private conversation says where its content lives, and on a backend
  // without a RAM disk that attachments touch the disk (the desktop's private notice).
  const linkOpen = link.phase === 'open';
  const [storage, setStorage] = useState<PrivateConversationStorage>();
  useEffect(() => {
    if (!privateConversation || !linkOpen) return;
    let current = true;
    void privateStorage.read(backendId, link.epoch).then((value) => { if (current) setStorage(value); });
    return () => { current = false; };
  }, [backendId, privateConversation, linkOpen, link.epoch]);

  // Starts the agent before the next prompt: when the conversation shows and
  // on every connection to its backend, at most every 30 s (the desktop's warm
  // effect). Busy is sampled then, not followed; a backend that cannot run
  // Claude Code here is not asked to.
  const regionCapability = claudeRegionCapability(provider, link.providers);
  useEffect(() => {
    if (!visible || !linkOpen || !state.conversationId || state.readOnly || archived || regionCapability) return;
    const { runtime: current, sending } = session.state.get();
    const status = current?.status;
    const busy = sending || status === 'running' || status === 'waitingPermission' || (!current && target.kind === 'conversation' && target.running);
    conversationWarmer.warm(backendId, state.conversationId, link.epoch, busy);
  }, [backendId, session, target, visible, linkOpen, link.epoch, state.conversationId, state.readOnly, archived, regionCapability]);
  const dismissRegionBlock = useCallback(() => session.dismissRegionBlock(), [session]);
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
  const { capabilities, canRetry, retry, running } = useChatControls(session, backendId, provider);
  const canPauseQueue = capabilities?.backendQueueControl === true;
  const canStopBackground = capabilities?.backgroundTaskStop === true && !state.readOnly;
  const stopBackground = useCallback(() => session.stopBackgroundTasks(), [session]);
  const changeGoal = useCallback((action: 'pause' | 'resume' | 'clear') => session.goal(action), [session]);
  // Forks from a reply (the desktop's `AgentMessageActions`); private and read-only conversations cannot fork.
  const forkScope: ForkScope = !onFork || state.readOnly || privateConversation || !capabilities?.controlActions?.includes('fork') ? 'none'
    : capabilities.controlActions.includes('forkAt') ? 'all' : 'latest';
  const notify = useNotify();
  const fork = useCallback<ForkHandler>((throughTurnId) => {
    const item = conversationList.find(backendId, session.state.get().conversationId);
    if (!item || !onFork) return;
    conversationActions.fork(item, throughTurnId).then(
      onFork,
      (error: unknown) => notify({ status: 'danger', title: error instanceof Error ? error.message : t('sess.forkFailed') }),
    );
  }, [backendId, session, onFork, notify, t]);
  // The backend compacts a private conversation only for Pi (the desktop's `/compact` rules).
  const canCompact = capabilities?.controlActions?.includes('compact') === true && !(privateConversation && provider !== 'pi');

  return (
    // automaticOffset measures the column in its window: the header's height differs by device (Android's status bar most of all), and a fixed offset left the composer partly under the keyboard. In a workbench page sheet it measures the sheet.
    <KeyboardAvoidingView behavior="padding" className="flex-1" automaticOffset>
      {/* The avoiding view pads itself above the keyboard: this child's height is what is left. */}
      <View className="flex-1" onLayout={(event) => setChatHeight(event.nativeEvent.layout.height)}>
        {state.opening && !items.length ? (
          <View className="flex-1 items-center justify-center gap-3">
            <Spinner />
            {link.phase !== 'open' ? <Text className="text-muted">{t('conversations.notConnected')}</Text> : null}
          </View>
        ) : (
          <View className="flex-1">
            <FlatList
              ref={listRef}
              inverted
              className="flex-1"
              contentContainerClassName={dense ? 'gap-3 px-3 py-3' : 'gap-4 px-4 py-4'}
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
            {showJump ? (
              <View pointerEvents="box-none" className="absolute inset-x-0 bottom-3 items-center">
                <Button size="sm" variant="secondary" startIcon={iconSource('chevron-double-down')} onPress={jumpToLatest}>{t('chat.scrollToLatest')}</Button>
              </View>
            ) : null}
          </View>
        )}
        <ScrollView ref={cardsRef} style={{ flexGrow: 0, maxHeight: cardsMaxHeight }} onContentSizeChange={revealRequests} contentContainerClassName="gap-2 px-3" keyboardShouldPersistTaps="handled">
          {runtime?.timeline.some((entry) => entry.detailLocked) ? <LockedHistoryNotice backendId={backendId} onLeave={onLeave} /> : null}
          {state.error ? <Notice status="danger" description={state.error} onClose={() => session.clearError()} closeLabel={t('common.close')} /> : null}
          {state.notice ? <Notice status="accent" title={state.notice.title} description={state.notice.description} onClose={() => session.clearNotice()} closeLabel={t('common.close')} /> : null}
          {state.readOnly ? <Notice status="warning" description={t('history.readOnlyPlaceholder')} /> : null}
          {privateConversation ? <Notice description={storage === 'disk' ? `${t('private.notice')} ${t('private.noticeDisk')}` : t('private.notice')} /> : null}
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
        <ClaudeRegionDialog block={state.regionBlock} onClose={dismissRegionBlock} />
        {!state.readOnly ? (
          <ChatComposer
            session={session}
            backendId={backendId}
            provider={provider}
            workspacePath={workspacePath}
            workspaceId={target.workspaceId}
            draftKey={draftKey}
            onProviderChange={onProviderChange}
            onPrivateSent={onPrivateSent}
            running={running}
            disabled={state.opening}
          />
        ) : null}
      </View>
    </KeyboardAvoidingView>
  );
});

/** Why Claude Code would not run (the desktop's region modal in `App.tsx`): the block's explanation and, when known, the detected region. */
function ClaudeRegionDialog({ block, onClose }: { block: ClaudeRegionBlock | null; onClose: () => void }) {
  const t = useT();
  // Kept through the closing animation, which still shows its text.
  const [shown, setShown] = useState(block);
  if (block && block !== shown) setShown(block);
  if (!shown) return null;
  return (
    <Dialog
      isOpen={block !== null}
      onClose={onClose}
      title={t('claudeRegion.title')}
      description={t(`claudeRegion.${shown.kind}`)}
      actions={<Button size="sm" onPress={onClose}>{t('common.close')}</Button>}
    >
      {shown.kind === 'unsupported' && shown.region ? <Text className="text-muted">{t('claudeRegion.detected', { region: shown.region })}</Text> : null}
    </Dialog>
  );
}
