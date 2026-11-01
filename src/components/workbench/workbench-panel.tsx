import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import { Button, Chip, Dialog, Menu, Tabs, Typography } from 'heroui-native';
import { useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { terminals } from '../../session';
import { useStore } from '../../session/store';
import { terminalIdFor } from '../../session/terminals';
import {
  USER_TAB_TYPES,
  createRunWatch,
  systemTabsFor,
  takeNewRuns,
  workbenchScope,
  workbenchTabs,
  type SystemTabType,
  type UserTabType,
  type WorkbenchItem,
} from '../../session/workbenchTabs';
import { Icon } from '../icon';
import { FilesPane } from './files-pane';
import { GitDiffPane } from './git-diff-pane';
import { AgentCallsPane, SshExecPane, SubagentsPane } from './run-panes';
import { TerminalPane } from './terminal-pane';

type IconName = ComponentProps<typeof Icon>['name'];

const TAB_META: Record<UserTabType | SystemTabType, { title: MessageKey; icon: IconName }> = {
  terminal: { title: 'workbench.tabTerminal', icon: 'terminal-outline' },
  files: { title: 'workbench.tabFiles', icon: 'folder-open-outline' },
  'git-diff': { title: 'workbench.tabGitDiff', icon: 'git-compare-outline' },
  subagents: { title: 'aside.subagentsTitle', icon: 'people-outline' },
  'agent-calls': { title: 'agentCalls.title', icon: 'git-network-outline' },
  'ssh-exec': { title: 'workbench.tabSshExec', icon: 'server-outline' },
};

export type WorkbenchTarget = {
  backendId: string;
  conversationId: string;
  workspaceId: string;
  workspacePath: string;
};

/**
 * Brings a system tab forward when its first new run arrives in the viewed
 * conversation (the desktop opens the Subagents tab the same way); replayed
 * history only marks runs as known. `onReveal` opens a collapsed workbench.
 */
export function useRevealNewRuns(target: WorkbenchTarget | null, runtime: ConversationRuntime | null, onReveal: () => void): void {
  const watches = useRef({ subagents: createRunWatch(), calls: createRunWatch(), ssh: createRunWatch() });
  const reveal = useEffectEvent(onReveal);
  const backendId = target?.backendId ?? '';
  const conversationId = target?.conversationId ?? '';
  const scope = workbenchScope(backendId, conversationId);
  useEffect(() => {
    if (!runtime || !conversationId) return;
    const sequence = runtime.appliedSequence;
    const fresh: SystemTabType | null = takeNewRuns(watches.current.subagents, conversationId, runtime.subagents, sequence).length ? 'subagents'
      : takeNewRuns(watches.current.calls, conversationId, runtime.agentCalls.map((call) => ({ id: call.childConversationId })), sequence).length ? 'agent-calls'
        : takeNewRuns(watches.current.ssh, conversationId, runtime.sshExecs, sequence).length ? 'ssh-exec'
          : null;
    if (!fresh) return;
    workbenchTabs.select(scope, fresh);
    reveal();
  }, [runtime, scope, conversationId]);
}

function CloseTerminalDialog({ open, onCancel, onConfirm }: { open: boolean; onCancel: () => void; onConfirm: () => void }) {
  const t = useT();
  return (
    <Dialog isOpen={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content>
          <View className="mb-5 gap-1.5">
            <Dialog.Title>{t('xterm.closeRunningTitle')}</Dialog.Title>
            <Dialog.Description>{t('xterm.closeRunningDescription')}</Dialog.Description>
          </View>
          <View className="flex-row justify-end gap-3">
            <Button variant="ghost" size="sm" onPress={onCancel}>{t('common.cancel')}</Button>
            <Button variant="danger" size="sm" onPress={onConfirm}>{t('xterm.closeRunningConfirm')}</Button>
          </View>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog>
  );
}

/**
 * The workbench beside (or, on a phone, over) a conversation: the user's
 * terminal, files and Git diff tabs plus the system tabs (subagents, agent
 * calls, agent SSH) the conversation has runs for. Ported from the desktop's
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
  const items = useMemo(() => tabs?.items ?? [], [tabs]);
  const system = useMemo(() => systemTabsFor(runtime), [runtime]);
  const [confirmClose, setConfirmClose] = useState<WorkbenchItem | null>(null);

  useEffect(() => {
    void workbenchTabs.hydrate(scope);
  }, [scope]);

  const wanted = tabs?.activeId ?? '';
  const active = items.some((item) => item.id === wanted) || system.some((type) => type === wanted)
    ? wanted
    : items[0]?.id ?? system[0] ?? '';
  const activeItem = items.find((item) => item.id === active);

  const titleOf = (item: WorkbenchItem) => {
    const same = items.filter((other) => other.type === item.type);
    const base = t(TAB_META[item.type].title);
    return same.length > 1 ? `${base} ${same.indexOf(item) + 1}` : base;
  };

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
            <Tabs value={active} onValueChange={(value) => workbenchTabs.select(scope, value)} variant="secondary">
              <Tabs.List>
                <Tabs.ScrollView scrollAlign="start">
                  <Tabs.Indicator />
                  {items.map((item) => (
                    <Tabs.Trigger key={item.id} value={item.id}>
                      <Icon name={TAB_META[item.type].icon} size={15} className="text-foreground" />
                      <Tabs.Label numberOfLines={1}>{titleOf(item)}</Tabs.Label>
                    </Tabs.Trigger>
                  ))}
                  {system.map((type) => (
                    <Tabs.Trigger key={type} value={type}>
                      <Icon name={TAB_META[type].icon} size={15} className="text-foreground" />
                      <Tabs.Label numberOfLines={1}>{t(TAB_META[type].title)}</Tabs.Label>
                      {type === 'subagents' && running ? <Chip size="sm" variant="soft" color="accent">{String(running)}</Chip> : null}
                    </Tabs.Trigger>
                  ))}
                </Tabs.ScrollView>
              </Tabs.List>
            </Tabs>
          ) : (
            <Typography.Paragraph type="body-sm" color="muted" className="px-2">{t('workbench.noTabs')}</Typography.Paragraph>
          )}
        </View>
        {activeItem ? (
          <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('workbench.closeTab', { title: titleOf(activeItem) })} onPress={() => requestClose(activeItem)}>
            <Icon name="close" size={18} className="text-foreground" />
          </Button>
        ) : null}
        <Menu>
          <Menu.Trigger asChild>
            <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('workbench.newTab')}>
              <Icon name="add" size={20} className="text-foreground" />
            </Button>
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Overlay />
            <Menu.Content presentation="popover" placement="bottom" align="end" width={200}>
              {USER_TAB_TYPES.map((type) => (
                <Menu.Item key={type} onPress={() => workbenchTabs.add(scope, type)}>
                  <Icon name={TAB_META[type].icon} size={18} className="text-foreground" />
                  <Menu.ItemTitle>{t(TAB_META[type].title)}</Menu.ItemTitle>
                </Menu.Item>
              ))}
            </Menu.Content>
          </Menu.Portal>
        </Menu>
        <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('app.closeAside')} onPress={onClose}>
          <Icon name={closeIcon} size={20} className="text-foreground" />
        </Button>
      </View>

      {!items.length && !system.length ? (
        <View className="flex-1 items-center justify-center gap-2 p-6">
          {USER_TAB_TYPES.map((type) => (
            <Button key={type} variant="secondary" onPress={() => workbenchTabs.add(scope, type)}>
              <Icon name={TAB_META[type].icon} size={18} className="text-foreground" />
              <Button.Label>{t(TAB_META[type].title)}</Button.Label>
            </Button>
          ))}
        </View>
      ) : null}

      {items.map((item) => (
        // Hidden panes stay mounted: a terminal keeps its page and scrollback.
        <View key={item.id} className={item.id === active ? 'flex-1' : 'hidden'}>
          {item.type === 'terminal' ? (
            <TerminalPane backendId={backendId} terminalId={terminalIdFor(conversationId, item.id)} cwd={workspacePath} workspaceId={workspaceId} />
          ) : item.type === 'files' ? (
            <FilesPane backendId={backendId} workspacePath={workspacePath} />
          ) : (
            <GitDiffPane backendId={backendId} workspacePath={workspacePath} />
          )}
        </View>
      ))}
      {active === 'subagents' ? <SubagentsPane runs={runtime?.subagents ?? []} /> : null}
      {active === 'agent-calls' ? <AgentCallsPane calls={runtime?.agentCalls ?? []} /> : null}
      {active === 'ssh-exec' ? <SshExecPane runs={runtime?.sshExecs ?? []} /> : null}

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
