import { useCallback, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { terminals } from '../../session';
import { useTerminalFontSize } from '../../session/preferences';
import { useStore } from '../../session/store';
import { IDLE_TERMINAL, terminalKey, type TerminalLaunch, type TerminalPhase } from '../../session/terminals';
import { Icon } from '../icon';
import { Tag } from '../tag';
import { Button, ButtonText } from '../ui/button';
import { Input, InputField } from '../ui/input';
import { Text } from '../ui/text';
import type { TerminalFind } from './terminal-bridge';
import { cdCommand, withControl } from './format';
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

type Bar = 'none' | 'find' | 'cd';

/**
 * One terminal tab: status and actions (find, change directory, stop,
 * restart, clear), the xterm view, and a row of keys a phone keyboard lacks.
 * Paths tapped in the output open through `onOpenPath`.
 */
export function TerminalPane({ backendId, terminalId, launch, onOpenPath, fontSize, onReconnect, autoOpen = true }: {
  backendId: string;
  terminalId: string;
  launch: Omit<TerminalLaunch, 'rows' | 'cols'>;
  /** A path tapped in the output, and the directory it is relative to. */
  onOpenPath?: (path: string, cwd: string) => void;
  /** Overrides the font size chosen in Settings. */
  fontSize?: number;
  /** An SSH terminal reconnects through its owner (which may ask for a password); others restart here. */
  onReconnect?: () => void;
  /** Off when the owner opens the terminal itself (an SSH start that sends a password). */
  autoOpen?: boolean;
}) {
  const t = useT();
  const preferredFontSize = useTerminalFontSize();
  const state = useStore(terminals.states, (all) => all[terminalKey(backendId, terminalId)] ?? IDLE_TERMINAL);
  const [ctrl, setCtrl] = useState(false);
  const [bar, setBar] = useState<Bar>('none');
  const [query, setQuery] = useState('');
  const [find, setFind] = useState<TerminalFind | null>(null);
  const [result, setResult] = useState<{ index: number; count: number } | null>(null);
  const [path, setPath] = useState('');
  const stream = terminals.stream(backendId, terminalId);
  const { cwd, workspaceId, ssh } = launch;
  const sshHost = ssh?.host;

  useEffect(() => {
    if (autoOpen) terminals.open(backendId, terminalId, { cwd, workspaceId, rows: 24, cols: 80, ...(sshHost ? { ssh: { host: sshHost } } : {}) });
  }, [backendId, terminalId, cwd, workspaceId, sshHost, autoOpen]);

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
  const onTitle = useCallback((title: string) => terminals.setTitle(backendId, terminalId, title), [backendId, terminalId]);
  const shellCwd = state.cwd || cwd;
  const openPath = useCallback((target: string) => onOpenPath?.(target, shellCwd), [onOpenPath, shellCwd]);
  const onFindResult = useCallback((index: number, count: number) => setResult({ index, count }), []);
  const phase = PHASES[state.phase];
  const ended = state.phase === 'exited' || state.phase === 'error';
  const running = state.phase === 'running' || state.phase === 'starting';

  const search = (direction: TerminalFind['direction']) => {
    if (!query) return;
    setFind((current) => ({ query, direction, nonce: (current?.nonce ?? 0) + 1 }));
  };
  const closeFind = () => {
    setQuery('');
    setResult(null);
    // An empty query clears the highlights.
    setFind((current) => ({ query: '', direction: 'next', nonce: (current?.nonce ?? 0) + 1 }));
  };
  const toggle = (next: Bar) => {
    if (bar === 'find') closeFind();
    setBar(bar === next ? 'none' : next);
    if (next === 'cd' && bar !== 'cd') setPath(shellCwd);
  };

  return (
    <View className="flex-1">
      <View className="h-11 flex-row items-center gap-1 border-b border-separator-border pl-3 pr-1">
        <Tag tone={phase.color}>{t(phase.key)}</Tag>
        <Text variant="caption-1" numberOfLines={1} className="ml-1 flex-1 text-text-secondary">
          {[sshHost, state.title || shellCwd].filter(Boolean).join(' · ')}
        </Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.find')} accessibilityState={{ selected: bar === 'find' }} onPress={() => toggle('find')}>
          <Icon name="search" size={17} className={bar === 'find' ? 'text-primary' : 'text-text-primary'} />
        </Button>
        {!sshHost ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.terminalPath')} accessibilityState={{ selected: bar === 'cd' }} isDisabled={!running} onPress={() => toggle('cd')}>
            <Icon name="folder-open-outline" size={17} className={bar === 'cd' ? 'text-primary' : 'text-text-primary'} />
          </Button>
        ) : null}
        {running ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.stopTerminal')} onPress={() => terminals.stop(backendId, terminalId)}>
            <Icon name="stop-circle-outline" size={18} className="text-text-primary" />
          </Button>
        ) : null}
        {ended ? (
          <Button
            size="icon"
            variant="ghost"
            accessibilityLabel={t('workbench.restartTerminal')}
            onPress={() => (onReconnect ? onReconnect() : terminals.restart(backendId, terminalId))}
          >
            <Icon name="refresh" size={18} className="text-text-primary" />
          </Button>
        ) : null}
        <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.clear')} onPress={onClear}>
          <Icon name="trash-bin-outline" size={18} className="text-text-primary" />
        </Button>
      </View>
      {bar === 'find' ? (
        <View className="flex-row items-center gap-1 border-b border-separator-border px-2 py-1.5">
          <Input className="h-9 flex-1">
            <InputField
              value={query}
              onChangeText={(text) => {
                setQuery(text);
                // Typing searches incrementally from the current match.
                setFind((current) => ({ query: text, direction: 'next', nonce: (current?.nonce ?? 0) + 1, incremental: true }));
              }}
              placeholder={t('xterm.find')}
              accessibilityLabel={t('xterm.find')}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              returnKeyType="search"
              onSubmitEditing={() => search('next')}
            />
          </Input>
          <Text variant="caption-1" className="min-w-12 text-center text-text-secondary">
            {query && result ? (result.count ? `${result.index + 1}/${result.count}` : t('xterm.noMatches')) : ''}
          </Text>
          <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.findPrevious')} isDisabled={!query} onPress={() => search('previous')}>
            <Icon name="chevron-up" size={17} className="text-text-primary" />
          </Button>
          <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.findNext')} isDisabled={!query} onPress={() => search('next')}>
            <Icon name="chevron-down" size={17} className="text-text-primary" />
          </Button>
          <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.closeFind')} onPress={() => { closeFind(); setBar('none'); }}>
            <Icon name="close" size={17} className="text-text-primary" />
          </Button>
        </View>
      ) : null}
      {bar === 'cd' ? (
        <View className="flex-row items-center gap-1 border-b border-separator-border px-2 py-1.5">
          <Input className="h-9 flex-1">
            <InputField
              value={path}
              onChangeText={setPath}
              accessibilityLabel={t('workbench.terminalPath')}
              autoCapitalize="none"
              autoCorrect={false}
              autoFocus
              returnKeyType="go"
              onSubmitEditing={() => {
                if (!path.trim()) return;
                send(cdCommand(path.trim()));
                setBar('none');
              }}
            />
          </Input>
          <Button size="icon" variant="ghost" accessibilityLabel={t('common.cancel')} onPress={() => setBar('none')}>
            <Icon name="close" size={17} className="text-text-primary" />
          </Button>
        </View>
      ) : null}
      {state.phase === 'exited' && state.exitCode !== null ? (
        <Text variant="caption-1" className="px-3 pt-2 text-text-secondary">{t('workbench.terminalExited', { code: state.exitCode })}</Text>
      ) : null}
      {state.phase === 'error' && state.error ? <Text variant="caption-1" className="px-3 pt-2 text-destructive">{state.error}</Text> : null}
      <View className="flex-1 bg-background-full">
        <TerminalView
          stream={stream}
          onInput={onInput}
          onResize={onResize}
          onClear={onClear}
          onTitle={onTitle}
          onOpenPath={onOpenPath ? openPath : undefined}
          onFindResult={onFindResult}
          find={find}
          fontSize={fontSize ?? preferredFontSize}
        />
      </View>
      <ScrollView horizontal keyboardShouldPersistTaps="always" className="max-h-12 border-t border-separator-border" contentContainerClassName="items-center gap-1.5 px-2 py-1.5">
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
