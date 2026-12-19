import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import { useIsFocused } from 'expo-router';
import { memo, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps, type JSX } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { conversationList, terminals } from '../../session';
import { useWantTitles } from '../../session/useConversations';
import { composerDrafts } from '../../session/composerDrafts';
import { useLiveViewPlacements, useWorkbenchSharing } from '../../session/preferences';
import { useShortcuts, workbenchTabShortcut, type ShortcutHandlers } from '../../session/shortcuts';
import { useStore } from '../../session/store';
import { IDLE_ACTIVITY, terminalActivities } from '../../session/terminalActivity';
import { terminalIdFor, terminalKey } from '../../session/terminals';
import {
  MAX_SIDE_CHATS,
  USER_TAB_TYPES,
  createAgentBrowserTabWatch,
  createAgentCameraWatch,
  createAgentComputerWatch,
  createRunWatch,
  systemTabsFor,
  takeNewAgentBrowserTab,
  takeNewAgentCameraSession,
  takeNewAgentComputerSession,
  takeNewRuns,
  workbenchScopeFor,
  workbenchTabs,
  workbenchTerminalOwner,
  type SystemTabType,
  type UserTabType,
  type WorkbenchItem,
} from '../../session/workbenchTabs';
import { AgentBrowserLiveView } from '../agent-desktop/agent-browser-live-view';
import { CameraLiveView } from '../agent-desktop/camera-live-view';
import { ComputerLiveView } from '../agent-desktop/computer-live-view';
import { Dialog } from '../dialog';
import { useNotify } from '../notify';
import { Icon, iconSource } from '../icon';
import type { IconProps } from '@todex/beui/beui/primitives/render-icon';
import { Menu, MenuContent, MenuItem } from '@todex/beui/beui/components/menu';
import { MenuButton } from '../menu-button';
import { useOpenDetail } from '../layout/use-open-detail';
import { Tabs, TabsList, TabsTrigger } from '@todex/beui/beui/components/tabs';
import { FilesPane } from './files-pane';
import { GitDiffPane } from './git-diff-pane';
import { BrowserPane, browserTabAvailable } from './browser-pane';
import { AgentCallsPane, SubagentsPane } from './run-panes';
import { SshExecPane } from './ssh-exec-pane';
import { resolveTerminalPath } from './format';
import { TerminalPane } from './terminal-pane';
import { SideChatPane, dropSideDraft, linkNewSideChat } from './side-chat-pane';
import { Button } from '@todex/beui/beui/components/button';
import { Text } from '../text';

type IconName = ComponentProps<typeof Icon>['name'];

const TAB_META: Record<UserTabType | SystemTabType, { title: MessageKey; icon: IconName }> = {
  terminal: { title: 'workbench.tabTerminal', icon: 'terminal-outline' },
  files: { title: 'workbench.tabFiles', icon: 'folder-open-outline' },
  'git-diff': { title: 'workbench.tabGitDiff', icon: 'git-compare-outline' },
  browser: { title: 'workbench.tabBrowser', icon: 'globe-outline' },
  chat: { title: 'workbench.tabChat', icon: 'chatbubble-outline' },
  subagents: { title: 'aside.subagentsTitle', icon: 'people-outline' },
  'agent-calls': { title: 'agentCalls.title', icon: 'git-network-outline' },
  'ssh-exec': { title: 'workbench.tabSshExec', icon: 'server-outline' },
  'agent-browser': { title: 'agentBrowser.title', icon: 'globe-outline' },
  'agent-computer': { title: 'computerSettings.title', icon: 'desktop-outline' },
  'agent-camera': { title: 'cameraSettings.title', icon: 'camera-outline' },
};

type TerminalDot = 'attention' | 'printing' | '';
const TERMINAL_DOT_CLASS: Record<Exclude<TerminalDot, ''>, string> = { attention: 'bg-primary', printing: 'bg-success' };
const terminalIcons = new Map<TerminalDot, (props: IconProps) => JSX.Element>();

/**
 * A terminal tab's icon, with a dot while output arrives or when something
 * finished out of sight (the desktop's `TerminalTabIcon`). One component per
 * dot, so a tab's icon only changes when its dot does.
 */
function terminalIcon(dot: TerminalDot): (props: IconProps) => JSX.Element {
  let icon = terminalIcons.get(dot);
  if (!icon) {
    const Base = iconSource('terminal-outline');
    icon = function TerminalTabIcon(props: IconProps) {
      return (
        <View>
          <Base {...props} />
          {dot ? <View className={`absolute -right-1 -top-0.5 size-2 rounded-full ${TERMINAL_DOT_CLASS[dot]}`} /> : null}
        </View>
      );
    };
    terminalIcons.set(dot, icon);
  }
  return icon;
}

/** The tabs the + menu offers: the browser only in a build that can show pages. */
const OFFERED_TAB_TYPES = USER_TAB_TYPES.filter((type) => type !== 'browser' || browserTabAvailable);

export type WorkbenchTarget = {
  backendId: string;
  conversationId: string;
  workspaceId: string;
  workspacePath: string;
};

/**
 * Brings a system tab forward when its first new run arrives in the viewed
 * conversation (the desktop opens the Subagents tab the same way), and the
 * agent browser's, Computer Use's or the camera's tab when the agent starts using it while
 * this device shows that live view in the workbench (the desktop's
 * `App.tsx` placement check); replayed history only marks runs as known.
 * `onReveal` opens a collapsed workbench.
 */
export function useRevealNewRuns(target: WorkbenchTarget | null, runtime: ConversationRuntime | null, onReveal: () => void): void {
  const watches = useRef({
    subagents: createRunWatch(),
    calls: createRunWatch(),
    ssh: createRunWatch(),
    browser: createAgentBrowserTabWatch(),
    computer: createAgentComputerWatch(),
    camera: createAgentCameraWatch(),
  });
  const placements = useLiveViewPlacements();
  const reveal = useEffectEvent(onReveal);
  const sharing = useWorkbenchSharing();
  const backendId = target?.backendId ?? '';
  const conversationId = target?.conversationId ?? '';
  const scope = workbenchScopeFor({ backendId, conversationId, workspaceId: target?.workspaceId ?? '' }, sharing);
  useEffect(() => {
    if (!runtime || !conversationId) return;
    const sequence = runtime.appliedSequence;
    // Every watch sees every update, so none of them mistakes later history for news.
    const subagents = takeNewRuns(watches.current.subagents, conversationId, runtime.subagents, sequence).length > 0;
    const calls = takeNewRuns(watches.current.calls, conversationId, runtime.agentCalls.map((call) => ({ id: call.childConversationId })), sequence).length > 0;
    const ssh = takeNewRuns(watches.current.ssh, conversationId, runtime.sshExecs, sequence).length > 0;
    const browser = takeNewAgentBrowserTab(watches.current.browser, conversationId, runtime) && placements.browser === 'workbench';
    const computer = takeNewAgentComputerSession(watches.current.computer, conversationId, runtime) && placements.computer === 'workbench';
    const camera = takeNewAgentCameraSession(watches.current.camera, conversationId, runtime) && placements.camera === 'workbench';
    const fresh: SystemTabType | null = subagents ? 'subagents'
      : calls ? 'agent-calls'
        : ssh ? 'ssh-exec'
          : computer ? 'agent-computer'
            : camera ? 'agent-camera'
            : browser ? 'agent-browser'
              : null;
    if (!fresh) return;
    workbenchTabs.select(scope, fresh);
    reveal();
  }, [runtime, scope, conversationId, placements]);
}

function CloseTerminalDialog({ open, onCancel, onConfirm }: { open: boolean; onCancel: () => void; onConfirm: () => void }) {
  const t = useT();
  return (
    <Dialog
      isOpen={open}
      onClose={onCancel}
      title={t('xterm.closeRunningTitle')}
      description={t('xterm.closeRunningDescription')}
      actions={
        <>
          <Button variant="ghost" size="sm" onPress={onCancel}>{t('common.cancel')}</Button>
          <Button variant="destructive" size="sm" onPress={onConfirm}>{t('xterm.closeRunningConfirm')}</Button>
        </>
      }
    />
  );
}

/**
 * The workbench beside (or, on a phone, over) a conversation: the user's
 * terminal, files, Git diff and browser tabs plus the system tabs (subagents, agent
 * calls, agent SSH, the agent's browser, Computer Use and camera) the conversation has runs for. Ported from the desktop's
 * `WorkbenchPanel`; panes stay mounted while hidden so terminals keep their view.
 */
export const WorkbenchPanel = memo(function WorkbenchPanel({ target, runtime, onClose, onLeave, closeIcon = 'chevron-forward', shown = true }: {
  target: WorkbenchTarget;
  runtime: ConversationRuntime | null;
  /** Collapses the workbench (wide) or dismisses it (phone). */
  onClose: () => void;
  /** Before it opens another conversation: the sheet over the chat closes; the column beside it stays. */
  onLeave?: () => void;
  closeIcon?: IconName;
  /** On screen (a collapsed column stays mounted but is not): a side chat is read only while shown. */
  shown?: boolean;
}) {
  const t = useT();
  const { backendId, conversationId, workspaceId, workspacePath } = target;
  // Per conversation, or shared by the workspace's conversations (Settings → General).
  const sharing = useWorkbenchSharing();
  const scope = workbenchScopeFor(target, sharing);
  const terminalOwner = workbenchTerminalOwner(target, sharing);
  const tabs = useStore(workbenchTabs.byScope, (all) => all[scope]);
  // A browser tab restored into a build that cannot show pages stays stored but hidden.
  const items = useMemo(() => (tabs?.items ?? []).filter((item) => item.type !== 'browser' || browserTabAvailable), [tabs]);
  const placements = useLiveViewPlacements();
  const system = useMemo(() => systemTabsFor(runtime, placements), [runtime, placements]);
  const [confirmClose, setConfirmClose] = useState<WorkbenchItem | null>(null);
  const notify = useNotify();
  const openDetail = useOpenDetail();
  const openAgentCallConversation = useCallback((childConversationId: string) => {
    if (workbenchTabs.openChat(scope, childConversationId)) return;
    onLeave?.();
    openDetail({ pathname: '/c/[backendId]/[conversationId]', params: { backendId, conversationId: childConversationId } });
  }, [backendId, onLeave, openDetail, scope]);

  useEffect(() => {
    void workbenchTabs.hydrate(scope);
  }, [scope]);

  const wanted = tabs?.activeId ?? '';
  const active = items.some((item) => item.id === wanted) || system.some((type) => type === wanted)
    ? wanted
    : items[0]?.id ?? system[0] ?? '';
  const activeItem = items.find((item) => item.id === active);
  // Lazy-mount user tabs on their first activation while the workbench is actually shown,
  // so opening a conversation with a collapsed column or multiple saved tabs does not
  // spin up every WebView, directory scan, Git diff, or side chat simultaneously.
  const [mountedIds, setMountedIds] = useState<ReadonlySet<string>>(() => (shown && activeItem ? new Set([activeItem.id]) : new Set()));
  if (shown && activeItem && !mountedIds.has(activeItem.id)) {
    const next = new Set(mountedIds);
    next.add(activeItem.id);
    setMountedIds(next);
  }

  // A terminal tab takes its program's title (OSC 0 / 2), as on the desktop.
  const terminalTitles = useStore(terminals.states, (all) => items
    .filter((item) => item.type === 'terminal')
    .map((item) => all[terminalKey(backendId, terminalIdFor(terminalOwner, item.id))]?.title ?? '')
    .join('\n'));
  // A side chat tab takes its conversation's title.
  const chatIds = useMemo(() => items.flatMap((item) => (item.type === 'chat' && item.conversationId ? [item.conversationId] : [])), [items]);
  useWantTitles(backendId, chatIds);
  const chatTitles = useStore(conversationList.byBackend, (all) => chatIds
    .map((id) => all[backendId]?.conversations.find((entry) => entry.id === id)?.title ?? '')
    .join('\n'));
  // Each terminal tab's dot, as one string so the strip renders only when a dot changes.
  const terminalDots = useStore(terminalActivities.state, (all) => items
    .filter((item) => item.type === 'terminal')
    .map((item) => {
      const activity = all[terminalKey(backendId, terminalIdFor(terminalOwner, item.id))] ?? IDLE_ACTIVITY;
      return activity.attention ? 'attention' : activity.printing ? 'printing' : '';
    })
    .join('\n'));
  const dotOf = (item: WorkbenchItem): TerminalDot => {
    const dot = terminalDots.split('\n')[items.filter((other) => other.type === 'terminal').indexOf(item)];
    return dot === 'attention' || dot === 'printing' ? dot : '';
  };
  const titleOf = (item: WorkbenchItem) => {
    const same = items.filter((other) => other.type === item.type);
    if (item.type === 'terminal') {
      const title = terminalTitles.split('\n')[same.indexOf(item)];
      if (title) return title;
    }
    if (item.type === 'chat') {
      const title = item.conversationId ? chatTitles.split('\n')[chatIds.indexOf(item.conversationId)] : '';
      return title || t('chat.newConversation');
    }
    const base = t(TAB_META[item.type].title);
    return same.length > 1 ? `${base} ${same.indexOf(item) + 1}` : base;
  };
  // The `@path` reference the composer's `@` menu inserts.
  const addToChat = useCallback((path: string) => {
    composerDrafts.append(backendId, conversationId, `@${path} `);
    notify({ status: 'success', title: t('filePreview.addToChat') });
  }, [backendId, conversationId, notify, t]);
  // A selected excerpt goes on its own line (the desktop adds it as a reference capsule).
  const addExcerpt = useCallback((text: string) => {
    composerDrafts.append(backendId, conversationId, `${text}\n`, { line: true });
  }, [backendId, conversationId]);
  const openInBrowser = useCallback((path: string) => workbenchTabs.openWebFile(scope, path), [scope]);
  const launch = useMemo(() => ({ cwd: workspacePath, workspaceId }), [workspacePath, workspaceId]);
  const openPath = useCallback((raw: string, cwd: string) => {
    const path = resolveTerminalPath(raw, cwd, workspacePath);
    if (path) workbenchTabs.openFile(scope, path);
    else notify({ status: 'warning', title: t('xterm.fileOutsideWorkspace') });
  }, [notify, scope, t, workspacePath]);

  const close = (item: WorkbenchItem) => {
    if (item.type === 'terminal') {
      terminals.close(backendId, terminalIdFor(terminalOwner, item.id));
      terminalActivities.forget(terminalKey(backendId, terminalIdFor(terminalOwner, item.id)));
    }
    // A side chat's conversation stays in the list; only its unsent draft goes.
    if (item.type === 'chat') dropSideDraft(backendId, item.id);
    workbenchTabs.close(scope, item.id);
  };
  const add = (type: UserTabType) => {
    if (type !== 'chat') {
      workbenchTabs.add(scope, type);
      return;
    }
    const item = workbenchTabs.addChat(scope);
    if (!item) notify({ status: 'warning', title: t('sideChat.tooMany', { count: MAX_SIDE_CHATS }) });
    else linkNewSideChat(target, item.id);
  };
  const requestClose = (item: WorkbenchItem) => {
    const terminalId = terminalIdFor(terminalOwner, item.id);
    // With shell integration, only a running command asks first (the desktop's
    // `commandRunning`); without it, any live shell does.
    const activity = terminalActivities.get(terminalKey(backendId, terminalId));
    const running = item.type === 'terminal' && terminals.state(backendId, terminalId).phase === 'running'
      && (!activity.integrated || activity.commandRunning);
    if (running) setConfirmClose(item);
    else close(item);
  };

  // The desktop's Mod+1…9 pick the tabs by position; Mod+W (the phone's own) closes the active one.
  const focused = useIsFocused();
  const shortcutHandlers: ShortcutHandlers = {};
  [...items.map((item) => item.id), ...system].forEach((id, index) => {
    const shortcut = workbenchTabShortcut(index);
    if (shortcut) shortcutHandlers[shortcut] = () => workbenchTabs.select(scope, id);
  });
  if (activeItem) shortcutHandlers.closeWorkbenchTab = () => requestClose(activeItem);
  useShortcuts(shortcutHandlers, shown && focused);

  const running = runtime?.subagents.filter((run) => run.status === 'running' || run.status === 'queued').length ?? 0;

  return (
    <View className="flex-1 bg-background">
      <View className="h-12 flex-row items-center gap-1 border-b border-border pl-2 pr-1">
        <View className="flex-1">
          {items.length || system.length ? (
            <Tabs value={active} onValueChange={(value) => workbenchTabs.select(scope, value)} className="h-12" variant="underline">
              <TabsList className="border-b-0">
                {items.map((item) => (
                  <TabsTrigger key={item.id} value={item.id} className="h-12" icon={item.type === 'terminal' ? terminalIcon(dotOf(item)) : iconSource(TAB_META[item.type].icon)}>
                    {titleOf(item)}
                  </TabsTrigger>
                ))}
                {system.map((type) => (
                  <TabsTrigger key={type} value={type} className="h-12" icon={iconSource(TAB_META[type].icon)}>
                    {type === 'subagents' && running ? `${t(TAB_META[type].title)} ${running}` : t(TAB_META[type].title)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          ) : (
            <Text size="sm" className="px-2 text-muted">{t('workbench.noTabs')}</Text>
          )}
        </View>
        {activeItem ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.closeTab', { title: titleOf(activeItem) })} onPress={() => requestClose(activeItem)} icon={iconSource('close')} />
        ) : null}
        <Menu>
          <MenuButton size="icon" variant="ghost" accessibilityLabel={t('workbench.newTab')} icon={iconSource('add')} />
          <MenuContent align="end" width={208}>
            {OFFERED_TAB_TYPES.map((type) => (
              <MenuItem key={type} icon={iconSource(TAB_META[type].icon)} onSelect={() => add(type)}>{t(TAB_META[type].title)}</MenuItem>
            ))}
          </MenuContent>
        </Menu>
        <Button size="icon" variant="ghost" accessibilityLabel={t('app.closeAside')} onPress={onClose} icon={iconSource(closeIcon)} />
      </View>

      {!items.length && !system.length ? (
        <View className="flex-1 items-center justify-center gap-2 p-6">
          {OFFERED_TAB_TYPES.map((type) => (
            <Button key={type} variant="outline" onPress={() => add(type)} startIcon={iconSource(TAB_META[type].icon)}>{t(TAB_META[type].title)}</Button>
          ))}
        </View>
      ) : null}

      {items.filter((item) => mountedIds.has(item.id)).map((item) => (
        // Hidden panes stay mounted once opened: a terminal keeps its page and scrollback.
        <View key={item.id} className={item.id === active ? 'flex-1' : 'hidden'}>
          {item.type === 'terminal' ? (
            <TerminalPane backendId={backendId} terminalId={terminalIdFor(terminalOwner, item.id)} launch={launch} onOpenPath={openPath} visible={shown && item.id === active} />
          ) : item.type === 'files' ? (
            <FilesPane
              backendId={backendId}
              workspacePath={workspacePath}
              target={item.path}
              onAddToChat={addToChat}
              onAddExcerpt={addExcerpt}
              onOpenInBrowser={browserTabAvailable ? openInBrowser : undefined}
            />
          ) : item.type === 'chat' ? (
            <SideChatPane target={target} item={item} scope={scope} visible={shown && item.id === active} onClose={() => close(item)} onLeave={onLeave} />
          ) : item.type === 'browser' ? (
            <BrowserPane
              backendId={backendId}
              conversationId={conversationId}
              scope={scope}
              itemId={item.id}
              url={item.url}
              file={item.file}
              visible={shown && item.id === active}
              workspacePath={workspacePath}
            />
          ) : (
            <GitDiffPane backendId={backendId} workspacePath={workspacePath} />
          )}
        </View>
      ))}
      {shown && active === 'subagents' ? <SubagentsPane runs={runtime?.subagents ?? []} /> : null}
      {shown && active === 'agent-calls' ? (
        <AgentCallsPane backendId={backendId} conversationId={conversationId} calls={runtime?.agentCalls ?? []} onOpenConversation={openAgentCallConversation} />
      ) : null}
      {shown && active === 'ssh-exec' ? <SshExecPane conversationId={conversationId} runs={runtime?.sshExecs ?? []} /> : null}
      {/* Mounted only while shown: the live view streams frames and keeps hardware active only then. */}
      {shown && active === 'agent-browser' ? <AgentBrowserLiveView variant="pane" backendId={backendId} conversationId={conversationId} state={runtime?.desktopBrowser} /> : null}
      {shown && active === 'agent-computer' ? <ComputerLiveView variant="pane" backendId={backendId} conversationId={conversationId} state={runtime?.desktopComputer} /> : null}
      {shown && active === 'agent-camera' ? <CameraLiveView variant="pane" backendId={backendId} conversationId={conversationId} state={runtime?.desktopCamera} /> : null}

      <CloseTerminalDialog
        open={confirmClose !== null}
        onCancel={() => setConfirmClose(null)}
        onConfirm={() => {
          if (confirmClose) close(confirmClose);
          setConfirmClose(null);
        }}
      />
    </View>
  );
});
