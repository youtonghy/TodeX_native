import type { ProviderKind } from '@todex/protocol/v2';
import { Redirect, Stack, router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { SafeAreaView } from '../../../components/safe-area-view';
import { ChatView, useChatControls, useChatSession } from '../../../components/chat/chat-view';
import { ConversationActionsSheet } from '../../../components/conversations/conversation-actions';
import { GitSheet } from '../../../components/git/git-sheet';
import { HeaderDetailsSheet } from '../../../components/chat/header-details';
import { Text } from '../../../components/text';
import { iconSource } from '../../../components/icon';
import { useOpenDetail } from '../../../components/layout/use-open-detail';
import { useWideLayout } from '../../../components/layout/use-wide-layout';
import { WorkbenchColumn, WorkbenchSheet, useWorkbenchOpen } from '../../../components/workbench/workbench-column';
import { useRevealNewRuns, type WorkbenchTarget } from '../../../components/workbench/workbench-panel';
import { useT } from '../../../i18n';
import { conversationActions, conversationList } from '../../../session';
import { DeletionWatcher, listPresence } from '../../../session/conversationPresence';
import { useNotify } from '../../../components/notify';
import type { ChatSession, ChatTarget } from '../../../session/chat';
import { newDraftTarget } from '../../../session/composerDrafts';
import { NONE_WORKSPACE_ID, type BackendConversations } from '../../../session/conversations';
import { links } from '../../../session/links';
import { useShortcuts } from '../../../session/shortcuts';
import { useStore } from '../../../session/store';
import { useWantTitles } from '../../../session/useConversations';
import { WORKBENCH_MIN_WIDTH, fitWorkbenchWidth, workbenchLayout } from '../../../session/workbenchLayout';
import { Button } from '@todex/beui/beui/components/button';
import { Spinner } from '../../../components/spinner';

const NEW = 'new';

/**
 * The inverted list sits inside a keyboard-avoiding column, so it cannot take the
 * automatic inset under SDK 58's transparent iOS header: keep the header opaque
 * (the navigation theme gives it the screen's background).
 */
const OPAQUE_HEADER = { headerTransparent: false, headerShadowVisible: false } as const;

/**
 * Subscribes only to the workbench-relevant slices of `session.state.runtime`
 * (subagents, agent calls, SSH execs, desktop live views) so streaming text
 * deltas never re-render the conversation screen or workbench.
 */
function useWorkbenchRuntime(session: ChatSession, active: boolean) {
  const hasRuntime = useStore(session.state, (s) => (active ? s.runtime !== null : false));
  const subagents = useStore(session.state, (s) => (active ? s.runtime?.subagents : undefined));
  const agentCalls = useStore(session.state, (s) => (active ? s.runtime?.agentCalls : undefined));
  const sshExecs = useStore(session.state, (s) => (active ? s.runtime?.sshExecs : undefined));
  const desktopBrowser = useStore(session.state, (s) => (active ? s.runtime?.desktopBrowser : undefined));
  const desktopComputer = useStore(session.state, (s) => (active ? s.runtime?.desktopComputer : undefined));
  const desktopCamera = useStore(session.state, (s) => (active ? s.runtime?.desktopCamera : undefined));
  return useMemo(() => {
    if (!active || !hasRuntime) return null;
    const current = session.state.get().runtime;
    if (!current) return null;
    return {
      ...current,
      subagents: subagents ?? current.subagents,
      agentCalls: agentCalls ?? current.agentCalls,
      sshExecs: sshExecs ?? current.sshExecs,
      desktopBrowser: desktopBrowser ?? current.desktopBrowser,
      desktopComputer: desktopComputer ?? current.desktopComputer,
      desktopCamera: desktopCamera ?? current.desktopCamera,
    };
  }, [active, agentCalls, desktopBrowser, desktopCamera, desktopComputer, hasRuntime, session, sshExecs, subagents]);
}

const SessionRevealBridge = memo(function SessionRevealBridge({ session, target, onReveal }: {
  session: ChatSession;
  target: WorkbenchTarget | null;
  onReveal: () => void;
}) {
  const runtime = useWorkbenchRuntime(session, target !== null);
  useRevealNewRuns(target, runtime, onReveal);
  return null;
});

const SessionWorkbenchColumn = memo(function SessionWorkbenchColumn({ session, target, available, open }: {
  session: ChatSession;
  target: WorkbenchTarget;
  available: number;
  open: boolean;
}) {
  const runtime = useWorkbenchRuntime(session, open);
  return <WorkbenchColumn target={target} runtime={runtime} available={available} />;
});

const SessionWorkbenchSheet = memo(function SessionWorkbenchSheet({ session, target, visible, onClose }: {
  session: ChatSession;
  target: WorkbenchTarget;
  visible: boolean;
  onClose: () => void;
}) {
  const runtime = useWorkbenchRuntime(session, visible);
  return <WorkbenchSheet target={target} runtime={runtime} visible={visible} onClose={onClose} />;
});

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
  const draftKey = newDraftTarget(target.workspaceId);
  const session = useChatSession(backendId, target, {
    draftKey,
    onCreated: (conversationId) => router.setParams({ conversationId }),
  });
  const conversationId = useStore(session.state, (s) => s.conversationId);
  const [provider, setProvider] = useState(initialProvider);
  const [menuOpen, setMenuOpen] = useState(false);
  const hasOutgoing = useStore(session.state, (s) => (menuOpen ? s.runtime?.timeline.some((entry) => entry.kind === 'outgoing') === true : false));
  // Only what the header and the actions sheet show, so other conversations' changes leave the chat alone.
  const listItem = (all: Record<string, BackendConversations>) => all[backendId]?.conversations.find((entry) => entry.id === conversationId);
  const listed = useStore(conversationList.byBackend, (all) => listItem(all) !== undefined);
  const listTitle = useStore(conversationList.byBackend, (all) => listItem(all)?.title);
  useWantTitles(backendId, conversationId ? [conversationId] : []);
  // Deleted elsewhere (another device, a history cleanup): once a loaded list no longer holds it, say so and leave.
  const notify = useNotify();
  const presence = useStore(conversationList.byBackend, (all) => listPresence(all[backendId], conversationId));
  const [deletion] = useState(() => new DeletionWatcher());
  const deletedId = conversationId;
  useEffect(() => {
    if (!deletion.update(presence) || !deletedId) return;
    // This device's own delete leaves through the menu's `onDeleted`.
    if (conversationActions.wasDeletedHere(backendId, deletedId)) return;
    notify({ status: 'warning', title: t('chat.deletedElsewhere') });
    router.dismissTo('/');
  }, [backendId, deletedId, deletion, notify, presence, t]);
  const menuItem = useStore(conversationList.byBackend, (all) => (menuOpen ? listItem(all) ?? null : null));
  const { wide } = useWideLayout();
  const [rowWidth, setRowWidth] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The turn list (the desktop's `TurnNavigator`), drawn by the chat, which scrolls to the pick.
  const [turnsOpen, setTurnsOpen] = useState(false);
  const closeTurns = useCallback(() => setTurnsOpen(false), []);
  const workbenchOpen = useWorkbenchOpen(rowWidth);
  // Beside the chat only when both fit (an iPad in portrait with the sidebar open does not): else over it.
  const besideChat = wide && fitWorkbenchWidth(WORKBENCH_MIN_WIDTH, rowWidth) > 0;

  // The workbench belongs to a conversation: a draft gets one once its first message creates it.
  const workbench = useMemo<WorkbenchTarget | null>(() => (conversationId ? {
    backendId,
    conversationId,
    workspaceId: target.workspaceId === NONE_WORKSPACE_ID ? '' : target.workspaceId,
    workspacePath,
  } : null), [backendId, conversationId, target.workspaceId, workspacePath]);
  const revealWorkbench = useCallback(() => {
    if (besideChat) workbenchLayout.setCollapsed(false);
  }, [besideChat]);
  // The composer's `/diff` selected the Git diff tab: beside the chat it unfolds, else the sheet opens.
  const showWorkbench = useCallback(() => {
    if (besideChat) workbenchLayout.setCollapsed(false);
    else setSheetOpen(true);
  }, [besideChat]);

  const { canRetry, retry, running } = useChatControls(session, backendId, provider);
  const openDetail = useOpenDetail();
  const openConversation = useCallback((nextId: string) => {
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: nextId } });
  }, [backendId, openDetail]);
  // A private send opens the private conversation in this one's place.
  const openPrivate = useCallback((nextId: string) => {
    const href = { pathname: '/c/[backendId]/[conversationId]' as const, params: { backendId, conversationId: nextId } };
    if (wide) openDetail(href);
    else router.replace(href);
  }, [backendId, openDetail, wide]);
  const hasWorkbench = workbench !== null;
  // The desktop's ⌥Mod+B (right panel) and ⇧Mod+G (Git menu), while this screen is the one shown.
  const focused = useIsFocused();
  useShortcuts({
    toggleAside: hasWorkbench ? () => (besideChat ? workbenchLayout.setCollapsed(workbenchOpen) : setSheetOpen((open) => !open)) : undefined,
    gitActions: workspacePath ? () => setGitOpen((open) => !open) : undefined,
  }, focused);
  // A new options object makes the navigator set them (and render the header) again: only when they change.
  const screenOptions = useMemo(() => ({
    ...OPAQUE_HEADER,
    title: listTitle || title,
    // The desktop's header details: the title opens the agent, workspace and Git status.
    headerTitle: listed ? () => (
      <Pressable accessibilityRole="button" accessibilityLabel={`${listTitle || title}, ${t('header.details')}`} onPress={() => setDetailsOpen(true)} hitSlop={8} className="max-w-56">
        <Text numberOfLines={1} className="font-semibold">{listTitle || title}</Text>
      </Pressable>
    ) : undefined,
    headerRight: listed ? () => (
      <View className="flex-row items-center">
        <Button size="icon" variant="ghost" accessibilityLabel={t('chat.turnNav')} onPress={() => setTurnsOpen(true)} icon={iconSource('list-outline')} />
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
  const switchProvider = useMemo(() => (target.kind === 'draft' && !conversationId
    ? (next: ProviderKind) => { if (session.switchDraftProvider(next)) setProvider(next); }
    : undefined), [session, conversationId, target.kind]);

  return (
    <View className="flex-1 flex-row bg-background" onLayout={(event) => setRowWidth(event.nativeEvent.layout.width)}>
      <SafeAreaView edges={['bottom']} className="flex-1 bg-background">
        <Stack.Screen options={screenOptions} />
        <SessionRevealBridge session={session} target={workbench} onReveal={revealWorkbench} />
        <ChatView
          session={session}
          backendId={backendId}
          target={target}
          provider={provider}
          onProviderChange={switchProvider}
          workspacePath={workspacePath}
          title={title}
          draftKey={draftKey}
          onFork={openConversation}
          onPrivateSent={openPrivate}
          turnsOpen={turnsOpen}
          onTurnsClose={closeTurns}
          onShowWorkbench={showWorkbench}
        />
        <ConversationActionsSheet item={menuItem} onClose={() => setMenuOpen(false)} onDeleted={() => router.dismissTo('/')} onRetry={canRetry && !running && hasOutgoing ? retry : undefined} />
      </SafeAreaView>
      {workbench && besideChat ? <SessionWorkbenchColumn session={session} target={workbench} available={rowWidth} open={workbenchOpen} /> : null}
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
      {listed ? (
        <HeaderDetailsSheet
          isOpen={detailsOpen}
          onClose={() => setDetailsOpen(false)}
          backendId={backendId}
          title={listTitle || title}
          provider={provider}
          workspaceName={workspaceName}
          workspacePath={workspacePath}
          onOpenGit={workspacePath ? () => setGitOpen(true) : undefined}
        />
      ) : null}
      {workbench && !besideChat ? <SessionWorkbenchSheet session={session} target={workbench} visible={sheetOpen} onClose={() => setSheetOpen(false)} /> : null}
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
