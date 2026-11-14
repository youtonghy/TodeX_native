import { LOCAL_TERMINAL_HOST, isSshFailureKind, sshHostEndpoint, type SshFailureKind, type SshHost } from '@todex/protocol/ssh';
import { Stack, router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Dialog } from '../../components/dialog';
import { Icon } from '../../components/icon';
import { PickerMenu } from '../../components/kanban/picker-menu';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Notice } from '../../components/notice';
import { useNotify } from '../../components/notify';
import { SshPasswordDialog, type EnteredPassword } from '../../components/ssh/password-dialog';
import { Tag } from '../../components/tag';
import { Button, ButtonText } from '../../components/ui/button';
import { Menu, MenuItem, MenuItemLabel } from '../../components/ui/menu';
import { Spinner } from '../../components/ui/spinner';
import { Text } from '../../components/ui/text';
import { useT, type MessageKey } from '../../i18n';
import { sshHosts, sshTerminalList, terminals } from '../../session';
import { isPaired } from '../../session/backends';
import type { SshTerminalEntry } from '../../session/sshHosts';
import { sshPasswords } from '../../session/sshPasswords';
import { useStore } from '../../session/store';
import { IDLE_TERMINAL, terminalKey, type TerminalPhase } from '../../session/terminals';
import { useBackends } from '../../session/useBackends';
import { useLinkStatus } from '../../session/useLinks';

const FAILURE_LABEL_KEYS: Record<SshFailureKind, MessageKey> = {
  hostKeyUnverified: 'ssh.failure.hostKeyUnverified',
  hostKeyChanged: 'ssh.failure.hostKeyChanged',
  authenticationFailed: 'ssh.failure.authenticationFailed',
  unreachable: 'ssh.failure.unreachable',
  timedOut: 'ssh.failure.timedOut',
  other: 'ssh.failure.other',
};

const PHASE_KEYS: Record<TerminalPhase, MessageKey> = {
  idle: 'terminal.idle', starting: 'terminal.starting', running: 'terminal.running',
  stopping: 'terminal.stopping', exited: 'terminal.exited', error: 'terminal.error',
};

const isPasswordHost = (host: SshHost) => host.managed?.authMethod === 'password';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** One action of a host's menu. */
type HostAction = { key: string; label: string; icon: React.ComponentProps<typeof Icon>['name']; onPress: () => void; destructive?: boolean };

function HostMenu({ actions, label }: { actions: HostAction[]; label: string }) {
  return (
    <Menu
      placement="bottom right"
      className="min-w-52"
      trigger={(triggerProps) => (
        <Button {...triggerProps} size="icon" variant="ghost" accessibilityLabel={label}>
          <Icon name="ellipsis-horizontal" size={18} className="text-text-primary" />
        </Button>
      )}
    >
      {actions.map((action) => (
        <MenuItem key={action.key} textValue={action.label} onPress={action.onPress} className="min-w-0 gap-2.5 px-3 py-2.5">
          <Icon name={action.icon} size={17} className={action.destructive ? 'text-destructive' : 'text-text-primary'} />
          <MenuItemLabel className={`text-sm ${action.destructive ? 'text-destructive' : ''}`}>{action.label}</MenuItemLabel>
        </MenuItem>
      ))}
    </Menu>
  );
}

function OpenTerminalRow({ backendId, entry, onOpen }: { backendId: string; entry: SshTerminalEntry; onOpen: () => void }) {
  const t = useT();
  const phase = useStore(terminals.states, (all) => (all[terminalKey(backendId, entry.id)] ?? IDLE_TERMINAL).phase);
  const label = entry.host === LOCAL_TERMINAL_HOST ? t('ssh.hosts.localChip') : entry.host;
  return (
    <ListGroupItem
      onPress={onOpen}
      prefix={<Icon name="terminal-outline" size={18} className="text-foreground-icon-secondary" />}
      title={label}
      description={new Date(entry.openedAt).toLocaleString()}
      suffix={(
        <View className="flex-row items-center gap-1">
          {phase !== 'idle' ? <Tag tone={phase === 'running' ? 'success' : phase === 'error' ? 'danger' : 'default'}>{t(PHASE_KEYS[phase])}</Tag> : null}
          <Button
            size="icon"
            variant="ghost"
            accessibilityLabel={t('ssh.connections.close')}
            onPress={() => {
              terminals.close(backendId, entry.id);
              sshTerminalList.remove(backendId, entry.id);
            }}
          >
            <Icon name="close" size={17} className="text-foreground-icon-primary" />
          </Button>
        </View>
      )}
    />
  );
}

/**
 * The terminal page (the desktop's SSH page, "终端"): per backend, the backend
 * machine's own shell, its SSH hosts (connect, test, disconnect, agent
 * access; TodeX-managed ones also edited and removed) and the SSH terminals
 * this client opened, which keep running in the backend between visits.
 */
export default function TerminalScreen() {
  const t = useT();
  const notify = useNotify();
  const { profiles } = useBackends();
  const paired = useMemo(() => profiles.filter((profile) => isPaired(profile) && !profile.disabled), [profiles]);
  const [picked, setPicked] = useState('');
  const backendId = paired.find((profile) => profile.id === picked)?.id ?? paired[0]?.id ?? '';
  const link = useLinkStatus(backendId);
  const open = link.phase === 'open';
  const state = useStore(sshHosts.byBackend, (all) => all[backendId]);
  const openTerminals = useStore(sshTerminalList.byBackend, (all) => all[backendId]);
  const [testing, setTesting] = useState<SshHost | null>(null);
  const [deleting, setDeleting] = useState<SshHost | null>(null);

  useEffect(() => { void sshTerminalList.hydrate(); }, []);
  useEffect(() => {
    if (open && backendId) void sshHosts.refresh(backendId);
  }, [open, backendId]);

  const openTerminal = (entry: SshTerminalEntry, passwordHost: boolean) => router.push({
    pathname: '/terminal/session',
    params: { backendId, id: entry.id, host: entry.host, ...(passwordHost ? { passwordHost: '1' } : {}) },
  });
  const connect = (host: string, passwordHost: boolean) => openTerminal(sshTerminalList.add(backendId, host), passwordHost);
  const hostOf = (alias: string) => state?.hosts.find((host) => host.alias === alias);

  const runTest = async (host: SshHost, entered?: EnteredPassword) => {
    try {
      const password = entered?.password ?? (isPasswordHost(host) ? await sshPasswords.load(backendId, host.alias) ?? undefined : undefined);
      if (isPasswordHost(host) && !password) { setTesting(host); return; }
      const result = await sshHosts.test(backendId, host.alias, password);
      if (result.ok) {
        notify({ status: 'success', title: t('ssh.hosts.testOk', { ms: result.durationMs }) });
        if (entered?.remember && password) await sshPasswords.save(backendId, host.alias, password).catch(() => undefined);
        return;
      }
      const reason = t(FAILURE_LABEL_KEYS[isSshFailureKind(result.failure) ? result.failure : 'other']);
      notify({ status: 'danger', title: t('ssh.hosts.testFailed'), description: [reason, result.detail].filter(Boolean).join(' · ') });
    } catch (error) {
      notify({ status: 'danger', title: t('ssh.hosts.testFailed'), description: errorText(error) });
    }
  };

  const actionsFor = (host: SshHost): HostAction[] => {
    const actions: HostAction[] = [
      { key: 'connect', label: t('ssh.hosts.connect'), icon: 'terminal-outline', onPress: () => connect(host.alias, isPasswordHost(host)) },
      { key: 'test', label: t('ssh.hosts.test'), icon: 'pulse-outline', onPress: () => { void runTest(host); } },
      {
        key: 'disconnect', label: t('ssh.hosts.disconnect'), icon: 'unlink-outline', onPress: () => {
          sshHosts.disconnect(backendId, host.alias).catch((error: unknown) => notify({ status: 'danger', title: t('ssh.hosts.disconnectFailed'), description: errorText(error) }));
        },
      },
      {
        key: 'agent', label: `${t('ssh.hosts.agentAccess')}${host.agentAccess ? ' ✓' : ''}`, icon: host.agentAccess ? 'shield-checkmark' : 'shield-outline', onPress: () => {
          sshHosts.setAgentAccess(backendId, host.alias, !host.agentAccess)
            .catch((error: unknown) => notify({ status: 'danger', title: t('ssh.hosts.agentAccessFailed'), description: errorText(error) }));
        },
      },
    ];
    if (host.source === 'managed') {
      actions.push(
        { key: 'edit', label: t('ssh.hosts.editHost'), icon: 'create-outline', onPress: () => router.push({ pathname: '/terminal/host', params: { backendId, alias: host.alias } }) },
        { key: 'delete', label: t('common.delete'), icon: 'trash-outline', destructive: true, onPress: () => setDeleting(host) },
      );
    }
    return actions;
  };

  const backendOptions = paired.map((profile) => ({ id: profile.id, label: profile.name }));
  const hosts = state?.hosts ?? [];

  return (
    <>
      <Stack.Screen
        options={{
          title: t('ssh.title'),
          headerRight: () => (
            <Button size="icon" variant="ghost" accessibilityLabel={t('ssh.hosts.add')} isDisabled={!open} onPress={() => router.push({ pathname: '/terminal/host', params: { backendId } })}>
              <Icon name="add" size={22} className="text-foreground-icon-primary" />
            </Button>
          ),
        }}
      />
      <ScrollView className="flex-1 bg-background-full" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="gap-4 p-4">
        {paired.length > 1 ? (
          <View className="flex-row">
            <PickerMenu icon="server-outline" title={t('settings.backendConnections')} value={backendId} options={backendOptions} onChange={setPicked} />
          </View>
        ) : null}
        {!backendId ? <Notice status="warning" description={t('conversations.notConnected')} /> : null}
        {backendId && !open ? <Notice status="warning" description={t('workbench.disconnected')} /> : null}
        {state?.status === 'error' ? <Notice status="danger" description={state.error} /> : null}

        {openTerminals?.length ? (
          <View className="gap-2">
            <Text variant="body-2" weight="medium" tone="secondary" className="px-3">{t('ssh.connections.terminalsTitle')}</Text>
            <ListGroup>
              {openTerminals.map((entry) => (
                <OpenTerminalRow
                  key={entry.id}
                  backendId={backendId}
                  entry={entry}
                  onOpen={() => openTerminal(entry, Boolean(hostOf(entry.host) && isPasswordHost(hostOf(entry.host) as SshHost)))}
                />
              ))}
            </ListGroup>
          </View>
        ) : null}

        <View className="gap-2">
          <Text variant="body-2" weight="medium" tone="secondary" className="px-3">{t('ssh.hosts.title')}</Text>
          {state?.status === 'loading' && !hosts.length ? <Spinner /> : null}
          <ListGroup>
            {state?.localTerminal ? (
              <ListGroupItem
                onPress={() => connect(LOCAL_TERMINAL_HOST, false)}
                prefix={<Icon name="desktop-outline" size={18} className="text-foreground-icon-secondary" />}
                title={t('ssh.hosts.localChip')}
                description={t('ssh.hosts.localHint')}
                suffix={<Icon name="chevron-forward" size={16} className="text-foreground-icon-secondary" />}
              />
            ) : null}
            {hosts.map((host) => (
              <ListGroupItem
                key={host.alias}
                onPress={() => connect(host.alias, isPasswordHost(host))}
                prefix={<Icon name="server-outline" size={18} className="text-text-secondary" />}
                title={host.alias}
                description={[sshHostEndpoint(host), host.resolved?.proxyJump ? t('ssh.hosts.via', { jump: host.resolved.proxyJump }) : '', host.resolveError ?? '']
                  .filter(Boolean).join(' · ')}
                suffix={(
                  <View className="flex-row items-center gap-1">
                    {isPasswordHost(host) ? <Tag>{t('ssh.hosts.passwordAuth')}</Tag> : null}
                    {host.agentAccess ? <Icon name="shield-checkmark" size={15} className="text-success" accessibilityLabel={t('ssh.hosts.agentAccess')} /> : null}
                    <HostMenu actions={actionsFor(host)} label={t('ssh.hosts.more')} />
                  </View>
                )}
              />
            ))}
          </ListGroup>
          {state?.status === 'ready' && !hosts.length ? (
            <View className="items-center gap-1 py-4">
              <Text weight="medium">{t('ssh.hosts.emptyTitle')}</Text>
              <Text variant="body-2" className="text-center text-text-secondary">{t('ssh.hosts.emptyHint')}</Text>
            </View>
          ) : hosts.length ? <Text variant="caption-1" className="px-1 text-text-secondary">{t('ssh.hosts.listHint')}</Text> : null}
        </View>
      </ScrollView>
      <SshPasswordDialog
        host={testing?.alias ?? null}
        onSubmit={(entered) => {
          const host = testing;
          setTesting(null);
          if (host) void runTest(host, entered);
        }}
        onCancel={() => setTesting(null)}
      />
      <Dialog
        isOpen={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t('ssh.deleteTitle')}
        description={t('ssh.hosts.deleteBody', { alias: deleting?.alias ?? '' })}
        actions={(
          <>
            <Button variant="ghost" size="sm" onPress={() => setDeleting(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button variant="destructive" size="sm" onPress={() => {
              const host = deleting;
              setDeleting(null);
              if (!host) return;
              sshHosts.remove(backendId, host.alias)
                .then(() => sshPasswords.forget(backendId, host.alias))
                .catch((error: unknown) => notify({ status: 'danger', title: t('ssh.deleteFailed'), description: errorText(error) }));
            }}>
              <ButtonText>{t('common.delete')}</ButtonText>
            </Button>
          </>
        )}
      />
    </>
  );
}
