import { LOCAL_TERMINAL_HOST } from '@todex/protocol/ssh';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from '../../components/safe-area-view';
import { SshPasswordDialog, type EnteredPassword } from '../../components/ssh/password-dialog';
import { TerminalPane } from '../../components/workbench/terminal-pane';
import { useT } from '../../i18n';
import { terminals } from '../../session';
import { sshPasswords } from '../../session/sshPasswords';
import { IDLE_TERMINAL, terminalKey } from '../../session/terminals';
import { useStore } from '../../session/store';

/**
 * One of this client's SSH terminals (or the backend machine's own shell,
 * `Local`), full screen. A password host sends its saved password, or asks
 * for one, with the start; reconnecting asks again. The shell keeps running
 * in the backend's PTY when the screen closes.
 */
export default function TerminalSessionScreen() {
  const t = useT();
  const { backendId, id, host, passwordHost } = useLocalSearchParams<{ backendId: string; id: string; host: string; passwordHost?: string }>();
  const needsPassword = passwordHost === '1';
  const state = useStore(terminals.states, (all) => all[terminalKey(backendId, id)] ?? IDLE_TERMINAL);
  const [asking, setAsking] = useState(false);
  const launch = { cwd: '', workspaceId: '', ssh: { host } };

  const start = useCallback((password: string | undefined, restart: boolean) => {
    const full = { ...launch, rows: 24, cols: 80 };
    if (restart) terminals.restart(backendId, id, password);
    else terminals.openWithPassword(backendId, id, full, password);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- launch is rebuilt from the params each render
  }, [backendId, id, host]);

  // A shell already running is attached to without a password.
  useEffect(() => {
    if (state.phase !== 'idle') return;
    if (!needsPassword) { start(undefined, false); return; }
    let alive = true;
    void sshPasswords.load(backendId, host).then((saved) => {
      if (!alive) return;
      if (saved) start(saved, false);
      else setAsking(true);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per opened terminal
  }, [backendId, id]);

  const [restarting, setRestarting] = useState(false);
  const submit = (entered: EnteredPassword) => {
    setAsking(false);
    if (entered.remember) void sshPasswords.save(backendId, host, entered.password).catch(() => undefined);
    start(entered.password, restarting || state.phase !== 'idle');
    setRestarting(false);
  };

  return (
    <SafeAreaView edges={['bottom']} className="flex-1 bg-background-full">
      <Stack.Screen options={{ title: host === LOCAL_TERMINAL_HOST ? t('ssh.hosts.localChip') : host, headerTransparent: false, headerShadowVisible: false }} />
      <View className="flex-1">
        <TerminalPane
          backendId={backendId}
          terminalId={id}
          launch={launch}
          autoOpen={false}
          onReconnect={() => {
            if (needsPassword) { setRestarting(true); setAsking(true); } else start(undefined, true);
          }}
        />
      </View>
      <SshPasswordDialog
        host={asking ? host : null}
        onSubmit={submit}
        onCancel={() => {
          setAsking(false);
          setRestarting(false);
          // Without a password a running shell still reattaches, and a new ssh asks in the terminal itself.
          if (state.phase === 'idle') start(undefined, false);
        }}
      />
    </SafeAreaView>
  );
}
