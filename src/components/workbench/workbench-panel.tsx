import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { terminals } from '../../session';
import { composerDrafts } from '../../session/composerDrafts';
import { useLiveViewPlacements } from '../../session/preferences';
import { useStore } from '../../session/store';
import { terminalIdFor, terminalKey } from '../../session/terminals';
import {
  USER_TAB_TYPES,
  createAgentBrowserTabWatch,
  createAgentComputerWatch,
  createRunWatch,
  systemTabsFor,
  takeNewAgentBrowserTab,
  takeNewAgentComputerSession,
  takeNewRuns,
  workbenchScope,
  workbenchTabs,
  type SystemTabType,
  type UserTabType,
  type WorkbenchItem,
} from '../../session/workbenchTabs';
import { AgentBrowserLiveView } from '../agent-desktop/agent-browser-live-view';
import { ComputerLiveView } from '../agent-desktop/computer-live-view';
import { Dialog } from '../dialog';
import { useNotify } from '../notify';
import { Icon } from '../icon';
import { Tag } from '../tag';
import { Button, ButtonText } from '../ui/button';
import { Menu, MenuItem, MenuItemLabel } from '../ui/menu';
import { Tabs, TabsTrigger, TabsTriggerText } from '../ui/tabs';
import { Text } from '../ui/text';
import { FilesPane } from './files-pane';
import { GitDiffPane } from './git-diff-pane';
import { BrowserPane, browserTabAvailable } from './browser-pane';
import { AgentCallsPane, SubagentsPane } from './run-panes';
import { SshExecPane } from './ssh-exec-pane';
import { resolveTerminalPath } from './format';
import { TerminalPane } from './terminal-pane';

type IconName = ComponentProps<typeof Icon>['name'];

const TAB_META: Record<UserTabType | SystemTabType, { title: MessageKey; icon: IconName }> = {
  terminal: { title: 'workbench.tabTerminal', icon: 'terminal-outline' },
  files: { title: 'workbench.tabFiles', icon: 'folder-open-outline' },
  'git-diff': { title: 'workbench.tabGitDiff', icon: 'git-compare-outline' },
  browser: { title: 'workbench.tabBrowser', icon: 'globe-outline' },
  subagents: { title: 'aside.subagentsTitle', icon: 'people-outline' },
  'agent-calls': { title: 'agentCalls.title', icon: 'git-network-outline' },
  'ssh-exec': { title: 'workbench.tabSshExec', icon: 'server-outline' },
  'agent-browser': { title: 'agentBrowser.title', icon: 'globe-outline' },
  'agent-computer': { title: 'computerSettings.title', icon: 'desktop-outline' },
};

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
 * agent browser's or Computer Use's tab when the agent starts using it while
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
  });
  const placements = useLiveViewPlacements();
  const reveal = useEffectEvent(onReveal);
  const backendId = target?.backendId ?? '';
  const conversationId = target?.conversationId ?? '';
  const scope = workbenchScope(backendId, conversationId);
  useEffect(() => {
    if (!runtime || !conversationId) return;
    const sequence = runtime.appliedSequence;
    // Every watch sees every update, so none of them mistakes later history for news.
    const subagents = takeNewRuns(watches.current.subagents, conversationId, runtime.subagents, sequence).length > 0;
    const calls = takeNewRuns(watches.current.calls, conversationId, runtime.agentCalls.map((call) => ({ id: call.childConversationId })), sequence).length > 0;
    const ssh = takeNewRuns(watches.current.ssh, conversationId, runtime.sshExecs, sequence).length > 0;
    const browser = takeNewAgentBrowserTab(watches.current.browser, conversationId, runtime) && placements.browser === 'workbench';
    const computer = takeNewAgentComputerSession(watches.current.computer, conversationId, runtime) && placements.computer === 'workbench';
    const fresh: SystemTabType | null = subagents ? 'subagents'
      : calls ? 'agent-calls'
        : ssh ? 'ssh-exec'
          : computer ? 'agent-computer'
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
          <Button variant="ghost" size="sm" onPress={onCancel}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button variant="destructive" size="sm" onPress={onConfirm}><ButtonText>{t('xterm.closeRunningConfirm')}</ButtonText></Button>
        </>
      }
    />
  );
}

/**
 * The workbench beside (or, on a phone, over) a conversation: the user's
 * terminal, files, Git diff and browser tabs plus the system tabs (subagents, agent
 * calls, agent SSH, the agent's browser and Computer Use) the conversation has runs for. Ported from the desktop's
 * `WorkbenchPanel`; panes stay mounted while hidden so terminals keep their view.
 */
export function WorkbenchPanel({ target, runtime, onClose, closeIcon = 'chevron-forward' }: {
  target: WorkbenchTarget;
  runtime: ConversationRuntime | null;
  /** Collapses the workbench (wide) or dismisses it (phone). */
  onClose: () => void;
  closeIcon?: IconName;
}) {
  const t = useT();
  const { backendId, conversationId, workspaceId, workspacePath } = target;
  const scope = workbenchScope(backendId, conversationId);
  const tabs = useStore(workbenchTabs.byScope, (all) => all[scope]);
  // A browser tab restored into a build that cannot show pages stays stored but hidden.
  const items = useMemo(() => (tabs?.items ?? []).filter((item) => item.type !== 'browser' || browserTabAvailable), [tabs]);
  const placements = useLiveViewPlacements();
  const system = useMemo(() => systemTabsFor(runtime, placements), [runtime, placements]);
  const [confirmClose, setConfirmClose] = useState<WorkbenchItem | null>(null);
  const notify = useNotify();

  useEffect(() => {
    void workbenchTabs.hydrate(scope);
  }, [scope]);

  const wanted = tabs?.activeId ?? '';
  const active = items.some((item) => item.id === wanted) || system.some((type) => type === wanted)
    ? wanted
    : items[0]?.id ?? system[0] ?? '';
  const activeItem = items.find((item) => item.id === active);

  // A terminal tab takes its program's title (OSC 0 / 2), as on the desktop.
  const terminalTitles = useStore(terminals.states, (all) => items
    .filter((item) => item.type === 'terminal')
    .map((item) => all[terminalKey(backendId, terminalIdFor(conversationId, item.id))]?.title ?? '')
    .join('\n'));
  const titleOf = (item: WorkbenchItem) => {
    const same = items.filter((other) => other.type === item.type);
    if (item.type === 'terminal') {
      const title = terminalTitles.split('\n')[same.indexOf(item)];
      if (title) return title;
    }
    const base = t(TAB_META[item.type].title);
    return same.length > 1 ? `${base} ${same.indexOf(item) + 1}` : base;
  };
  // The `@path` reference the composer's `@` menu inserts.
  const addToChat = useCallback((path: string) => {
    composerDrafts.append(backendId, conversationId, `@${path} `);
    notify({ status: 'success', title: t('filePreview.addToChat') });
  }, [backendId, conversationId, notify, t]);
  const launch = useMemo(() => ({ cwd: workspacePath, workspaceId }), [workspacePath, workspaceId]);
  const openPath = useCallback((raw: string, cwd: string) => {
    const path = resolveTerminalPath(raw, cwd, workspacePath);
    if (path) workbenchTabs.openFile(scope, path);
    else notify({ status: 'warning', title: t('xterm.fileOutsideWorkspace') });
  }, [notify, scope, t, workspacePath]);

  const close = (item: WorkbenchItem) => {
    if (item.type === 'terminal') terminals.close(backendId, terminalIdFor(conversationId, item.id));
    workbenchTabs.close(scope, item.id);
  };
  const requestClose = (item: WorkbenchItem) => {
    const running = item.type === 'terminal' && terminals.state(backendId, terminalIdFor(conversationId, item.id)).phase === 'running';
    if (running) setConfirmClose(item);
    else close(item);
  };

  const running = runtime?.subagents.filter((run) => run.status === 'running' || run.status === 'queued').length ?? 0;

  return (
    <View className="flex-1 bg-background">
      <View className="h-12 flex-row items-center gap-1 border-b border-border pl-2 pr-1">
        <View className="flex-1">
          {items.length || system.length ? (
            <Tabs value={active} onValueChange={(value) => workbenchTabs.select(scope, value)} variant="underlined" scrollable className="h-12 border-b-0">
              {items.map((item) => (
                <TabsTrigger key={item.id} value={item.id} className="h-12">
                  <Icon name={TAB_META[item.type].icon} size={15} className={item.id === active ? 'text-foreground' : 'text-muted-foreground'} />
                  <TabsTriggerText numberOfLines={1}>{titleOf(item)}</TabsTriggerText>
                </TabsTrigger>
              ))}
              {system.map((type) => (
                <TabsTrigger key={type} value={type} className="h-12">
                  <Icon name={TAB_META[type].icon} size={15} className={type === active ? 'text-foreground' : 'text-muted-foreground'} />
                  <TabsTriggerText numberOfLines={1}>{t(TAB_META[type].title)}</TabsTriggerText>
                  {type === 'subagents' && running ? <Tag tone="accent">{String(running)}</Tag> : null}
                </TabsTrigger>
              ))}
            </Tabs>
          ) : (
            <Text size="sm" className="px-2 text-muted-foreground">{t('workbench.noTabs')}</Text>
          )}
        </View>
        {activeItem ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.closeTab', { title: titleOf(activeItem) })} onPress={() => requestClose(activeItem)}>
            <Icon name="close" size={18} className="text-foreground" />
          </Button>
        ) : null}
        <Menu
          placement="bottom right"
          className="w-52"
          trigger={(triggerProps) => (
            <Button {...triggerProps} size="icon" variant="ghost" accessibilityLabel={t('workbench.newTab')}>
              <Icon name="add" size={20} className="text-foreground" />
            </Button>
          )}
        >
          {OFFERED_TAB_TYPES.map((type) => (
            <MenuItem key={type} textValue={t(TAB_META[type].title)} onPress={() => workbenchTabs.add(scope, type)} className="min-w-0 gap-2.5 px-3 py-2.5">
              <Icon name={TAB_META[type].icon} size={18} className="text-foreground" />
              <MenuItemLabel className="text-sm">{t(TAB_META[type].title)}</MenuItemLabel>
            </MenuItem>
          ))}
        </Menu>
        <Button size="icon" variant="ghost" accessibilityLabel={t('app.closeAside')} onPress={onClose}>
          <Icon name={closeIcon} size={20} className="text-foreground" />
        </Button>
      </View>

      {!items.length && !system.length ? (
        <View className="flex-1 items-center justify-center gap-2 p-6">
          {OFFERED_TAB_TYPES.map((type) => (
            <Button key={type} variant="outline" onPress={() => workbenchTabs.add(scope, type)}>
              <Icon name={TAB_META[type].icon} size={18} className="text-foreground" />
              <ButtonText>{t(TAB_META[type].title)}</ButtonText>
            </Button>
          ))}
        </View>
      ) : null}

      {items.map((item) => (
        // Hidden panes stay mounted: a terminal keeps its page and scrollback.
        <View key={item.id} className={item.id === active ? 'flex-1' : 'hidden'}>
          {item.type === 'terminal' ? (
            <TerminalPane backendId={backendId} terminalId={terminalIdFor(conversationId, item.id)} launch={launch} onOpenPath={openPath} />
          ) : item.type === 'files' ? (
            <FilesPane backendId={backendId} workspacePath={workspacePath} target={item.path} onAddToChat={addToChat} />
          ) : item.type === 'browser' ? (
            <BrowserPane
              backendId={backendId}
              conversationId={conversationId}
              scope={scope}
              itemId={item.id}
              url={item.url}
              visible={item.id === active}
              workspacePath={workspacePath}
            />
          ) : (
            <GitDiffPane backendId={backendId} workspacePath={workspacePath} />
          )}
        </View>
      ))}
      {active === 'subagents' ? <SubagentsPane runs={runtime?.subagents ?? []} /> : null}
      {active === 'agent-calls' ? <AgentCallsPane calls={runtime?.agentCalls ?? []} /> : null}
      {active === 'ssh-exec' ? <SshExecPane conversationId={conversationId} runs={runtime?.sshExecs ?? []} /> : null}
      {/* Mounted only while shown: the live view streams frames only then. */}
      {active === 'agent-browser' ? <AgentBrowserLiveView variant="pane" backendId={backendId} conversationId={conversationId} state={runtime?.desktopBrowser} /> : null}
      {active === 'agent-computer' ? <ComputerLiveView variant="pane" backendId={backendId} conversationId={conversationId} state={runtime?.desktopComputer} /> : null}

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
}
