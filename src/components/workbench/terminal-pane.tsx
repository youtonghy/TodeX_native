import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { terminals } from '../../session';
import { useStore } from '../../session/store';
import { terminalKey, type TerminalPhase, type TerminalState } from '../../session/terminals';
import { Icon } from '../icon';
import { Tag } from '../tag';
import { Button, ButtonText } from '../ui/button';
import { Text } from '../ui/text';
import { withControl } from './format';
import { TerminalView } from './terminal-view';

const PHASES: Record<TerminalPhase, { key: MessageKey; color: 'default' | 'success' | 'warning' | 'danger' }> = {
  idle: { key: 'terminal.idle', color: 'default' },
  starting: { key: 'terminal.starting', color: 'warning' },
  running: { key: 'terminal.running', color: 'success' },
  stopping: { key: 'terminal.stopping', color: 'warning' },
  exited: { key: 'terminal.exited', color: 'default' },
  error: { key: 'terminal.error', color: 'danger' },
};

/** Keys a phone keyboard lacks, as the bytes a terminal expects (normal cursor mode). */
const KEYS: { label: string; a11y: MessageKey; data: string }[] = [
  { label: 'Esc', a11y: 'workbench.keyEsc', data: '\x1b' },
  { label: 'Tab', a11y: 'workbench.keyTab', data: '\t' },
  { label: '↑', a11y: 'workbench.keyUp', data: '\x1b[A' },
  { label: '↓', a11y: 'workbench.keyDown', data: '\x1b[B' },
  { label: '←', a11y: 'workbench.keyLeft', data: '\x1b[D' },
  { label: '→', a11y: 'workbench.keyRight', data: '\x1b[C' },
];

const IDLE: TerminalState = { phase: 'idle', cwd: '', shell: '', exitCode: null, error: '' };

/** One terminal tab: status and actions, the xterm view, and a row of keys a phone keyboard lacks. */
export function TerminalPane({ backendId, terminalId, cwd, workspaceId }: {
  backendId: string;
  terminalId: string;
  cwd: string;
  workspaceId: string;
}) {
  const t = useT();
  const state = useStore(terminals.states, (all) => all[terminalKey(backendId, terminalId)] ?? IDLE);
  const [ctrl, setCtrl] = useState(false);
  const stream = terminals.stream(backendId, terminalId);

  useEffect(() => {
    terminals.open(backendId, terminalId, { cwd, workspaceId, rows: 24, cols: 80 });
  }, [backendId, terminalId, cwd, workspaceId]);

  const send = useCallback((data: string) => terminals.input(backendId, terminalId, data), [backendId, terminalId]);
  const onInput = useCallback((data: string) => {
    if (!ctrl) {
      send(data);
      return;
    }
    setCtrl(false);
    send(withControl(data));
  }, [ctrl, send]);
  const onResize = useCallback((rows: number, cols: number) => terminals.resize(backendId, terminalId, rows, cols), [backendId, terminalId]);
  const onClear = useCallback(() => terminals.clear(backendId, terminalId), [backendId, terminalId]);
  const phase = PHASES[state.phase];
  const ended = state.phase === 'exited' || state.phase === 'error';

  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-2 border-b border-border px-3">
        <Tag tone={phase.color}>{t(phase.key)}</Tag>
        <Text size="xs" numberOfLines={1} className="flex-1 text-muted-foreground">{state.cwd || cwd}</Text>
        {ended ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.restartTerminal')} onPress={() => terminals.restart(backendId, terminalId)}>
            <Icon name="refresh" size={18} className="text-foreground" />
          </Button>
        ) : null}
        <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.clear')} onPress={onClear}>
          <Icon name="trash-bin-outline" size={18} className="text-foreground" />
        </Button>
      </View>
      {state.phase === 'exited' && state.exitCode !== null ? (
        <Text size="xs" className="px-3 pt-2 text-muted-foreground">{t('workbench.terminalExited', { code: state.exitCode })}</Text>
      ) : null}
      <View className="flex-1 bg-background">
        <TerminalView stream={stream} onInput={onInput} onResize={onResize} onClear={onClear} />
      </View>
      <ScrollView horizontal keyboardShouldPersistTaps="always" className="max-h-12 border-t border-border" contentContainerClassName="items-center gap-1.5 px-2 py-1.5">
        <Button
          size="sm"
          variant={ctrl ? 'default' : 'secondary'}
          accessibilityLabel={t('workbench.keyCtrl')}
          accessibilityState={{ selected: ctrl }}
          onPress={() => setCtrl((value) => !value)}
        >
          <ButtonText>Ctrl</ButtonText>
        </Button>
        {KEYS.map((key) => (
          <Button key={key.label} size="sm" variant="secondary" accessibilityLabel={t(key.a11y)} onPress={() => send(key.data)}>
            <ButtonText>{key.label}</ButtonText>
          </Button>
        ))}
      </ScrollView>
    </View>
  );
}
