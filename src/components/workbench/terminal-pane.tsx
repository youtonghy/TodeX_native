import { isLocalTerminalHost } from '@todex/protocol/ssh';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { KeyboardAvoidingView, KeyboardController, useKeyboardState } from 'react-native-keyboard-controller';
import { useT, type MessageKey } from '../../i18n';
import { pickPhotos, readClipboard } from '../../platform/attachments';
import { terminals } from '../../session';
import { links } from '../../session/links';
import { terminalActivities, IDLE_ACTIVITY, type TerminalNotice } from '../../session/terminalActivity';
import { terminalImagePaste, uploadTerminalImages } from '../../session/terminalImages';
import type { AttachmentSource } from '../../session/uploads';
import { useTerminalCursorStyle, useTerminalFontSize } from '../../session/preferences';
import { useStore } from '../../session/store';
import { IDLE_TERMINAL, terminalKey, type TerminalLaunch, type TerminalPhase } from '../../session/terminals';
import { iconSource } from '../icon';
import { Menu, MenuContent, MenuItem } from '@todex/beui/beui/components/menu';
import { MenuButton } from '../menu-button';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Dialog } from '../dialog';
import type { TerminalFind, TerminalPaste } from './terminal-bridge';
import { cdCommand, withControl } from './format';
import { TerminalView } from './terminal-view';
import { Button } from '@todex/beui/beui/components/button';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';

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

/** How much of a held paste the confirmation shows, as on the desktop. */
const PASTE_PREVIEW_LENGTH = 2000;

/** Images picked for one paste at most. */
const IMAGE_PICK_LIMIT = 8;

/** The bar's colour per OSC 9;4 state: value, error, indeterminate, paused. */
const PROGRESS_COLORS = { 1: 'bg-primary', 2: 'bg-destructive', 3: 'bg-muted', 4: 'bg-warning' } as const;

/**
 * One terminal tab: status and actions (find, change directory, stop,
 * restart, clear), the xterm view, and a row of keys a phone keyboard lacks
 * and a paste key. A multi-line paste the shell would run line by line asks
 * first, as the desktop's `XtermTerminal` does.
 * Paths tapped in the output open through `onOpenPath`. The image key uploads
 * a picked or copied image to the backend machine and pastes its path, as
 * the desktop's image paste does. The tab's activity (`session/terminalActivity.ts`)
 * follows the output and the OSC sequences programs send: the directory,
 * running commands, progress, notices, clipboard writes and finished commands
 * out of sight. The on-screen keyboard
 * shrinks the pane, wherever it sits (its own screen, the phone's page sheet,
 * the column beside the chat), so the key row rides on the keyboard and the
 * terminal refits to keep the prompt in view.
 */
export function TerminalPane({ backendId, terminalId, launch, onOpenPath, fontSize, onReconnect, autoOpen = true, visible = true }: {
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
  /** The tab is on screen: what it reports is seen, and only then may a program set the clipboard. */
  visible?: boolean;
}) {
  const t = useT();
  const notify = useNotify();
  const preferredFontSize = useTerminalFontSize();
  const cursorStyle = useTerminalCursorStyle();
  const key = terminalKey(backendId, terminalId);
  const state = useStore(terminals.states, (all) => all[key] ?? IDLE_TERMINAL);
  const cwdReported = useStore(terminalActivities.state, (all) => (all[key] ?? IDLE_ACTIVITY).cwd);
  const progress = useStore(terminalActivities.state, (all) => (all[key] ?? IDLE_ACTIVITY).progress);
  const [uploading, setUploading] = useState(false);
  const [ctrl, setCtrl] = useState(false);
  const [bar, setBar] = useState<Bar>('none');
  const [query, setQuery] = useState('');
  const [find, setFind] = useState<TerminalFind | null>(null);
  const [result, setResult] = useState<{ index: number; count: number } | null>(null);
  const [path, setPath] = useState('');
  const [paste, setPaste] = useState<TerminalPaste | null>(null);
  // A multi-line paste waiting for the user, and what pastes it.
  const [pendingPaste, setPendingPaste] = useState<string | null>(null);
  const acceptPaste = useRef<(() => void) | null>(null);
  const keyboardShown = useKeyboardState((keyboard) => keyboard.isVisible);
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
  const shellCwd = cwdReported || state.cwd || cwd;
  // What the tab reports, after the desktop's WorkbenchPanel terminal handlers.
  const visibleRef = useRef(visible);
  useLayoutEffect(() => {
    visibleRef.current = visible;
  });
  useEffect(() => {
    if (visible) terminalActivities.seen(key);
  }, [visible, key]);
  const label = sshHost ? `ssh ${sshHost}` : t('workbench.tabTerminal');
  const tell = useCallback((notice: TerminalNotice) => {
    if (notice.kind === 'clipboard') {
      Clipboard.setStringAsync(notice.text)
        .then(() => notify({ title: t('terminal.clipboardWritten', { count: notice.text.length }) }))
        .catch((error: unknown) => console.warn('terminal clipboard write failed', error));
    } else if (notice.kind === 'notification') {
      notify({ title: notice.title || label, description: notice.body });
    } else {
      const seconds = String(Math.round(notice.durationMs / 1000));
      notify({
        title: t('xterm.commandFinished', { terminal: label }),
        description: notice.exitCode === null || notice.exitCode === 0
          ? t('xterm.commandSucceeded', { seconds })
          : t('xterm.commandFailed', { code: String(notice.exitCode), seconds }),
      });
    }
  }, [label, notify, t]);
  const onOutput = useCallback(() => terminalActivities.output(key), [key]);
  const onOsc = useCallback((ident: number, data: string, replay: boolean) => {
    const notice = terminalActivities.osc(key, ident, data, { visible: visibleRef.current, replay });
    if (notice) tell(notice);
  }, [key, tell]);
  const onBell = useCallback(() => terminalActivities.bell(key, visibleRef.current), [key]);

  // Images go to the backend machine (a shell there, or the `Local` host); SSH hosts would need SFTP.
  const canPasteImages = !sshHost || isLocalTerminalHost(sshHost);
  const pasteImages = async (load: () => Promise<AttachmentSource[]>) => {
    const api = links.link(backendId)?.api();
    if (!api || uploading) return;
    let sources: AttachmentSource[];
    try {
      sources = (await load()).filter((source) => source.mimeType.toLowerCase().startsWith('image/'));
    } catch (error) {
      notify({ status: 'danger', title: t('xterm.imageUploadFailed'), description: error instanceof Error ? error.message : String(error) });
      return;
    }
    if (!sources.length) return;
    setUploading(true);
    notify({ title: t('xterm.imageUploading', { count: String(sources.length) }) });
    try {
      const paths = await uploadTerminalImages(api, sources);
      const text = terminalImagePaste(paths);
      setPaste((current) => ({ text, nonce: (current?.nonce ?? 0) + 1 }));
    } catch (error) {
      notify({ status: 'danger', title: t('xterm.imageUploadFailed'), description: error instanceof Error ? error.message : String(error) });
    } finally {
      setUploading(false);
    }
  };
  const clipboardImage = async (): Promise<AttachmentSource[]> => {
    const content = await readClipboard();
    if (content.kind === 'image') return [content.source];
    notify({ status: 'warning', title: t('xterm.clipboardNoImage') });
    return [];
  };
  const openPath = useCallback((target: string) => onOpenPath?.(target, shellCwd), [onOpenPath, shellCwd]);
  const onFindResult = useCallback((index: number, count: number) => setResult({ index, count }), []);
  const onConfirmPaste = useCallback((text: string, accept: () => void) => {
    acceptPaste.current = accept;
    setPendingPaste(text);
  }, []);
  const closePaste = () => {
    acceptPaste.current = null;
    setPendingPaste(null);
  };
  const pasteClipboard = () => {
    Clipboard.getStringAsync()
      .then((text) => {
        if (text) setPaste((current) => ({ text, nonce: (current?.nonce ?? 0) + 1 }));
      })
      .catch((error: unknown) => console.warn('terminal paste failed', error));
  };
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
    // automaticOffset measures the pane in its window: under a header, in a page sheet or beside the chat.
    <KeyboardAvoidingView behavior="padding" automaticOffset style={{ flex: 1 }}>
      <View className="h-11 flex-row items-center gap-1 border-b border-border pl-3 pr-1">
        <Tag tone={phase.color}>{t(phase.key)}</Tag>
        <Text size="xs" numberOfLines={1} className="ml-1 flex-1 text-muted">
          {[sshHost, state.title || shellCwd].filter(Boolean).join(' · ')}
        </Text>
        <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.find')} accessibilityState={{ selected: bar === 'find' }} onPress={() => toggle('find')} icon={iconSource('search')} />
        {!sshHost ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.terminalPath')} accessibilityState={{ selected: bar === 'cd' }} disabled={!running} onPress={() => toggle('cd')} icon={iconSource('folder-open-outline')} />
        ) : null}
        {running ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.stopTerminal')} onPress={() => terminals.stop(backendId, terminalId)} icon={iconSource('stop-circle-outline')} />
        ) : null}
        {ended ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.restartTerminal')} onPress={() => (onReconnect ? onReconnect() : terminals.restart(backendId, terminalId))} icon={iconSource('refresh')} />
        ) : null}
        <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.clear')} onPress={onClear} icon={iconSource('trash-bin-outline')} />
      </View>
      {bar === 'find' ? (
        <View className="flex-row items-center gap-1 border-b border-border px-2 py-1.5">
          <Input className="flex-1" value={query} onChangeText={(text) => {
                setQuery(text);
                // Typing searches incrementally from the current match.
                setFind((current) => ({ query: text, direction: 'next', nonce: (current?.nonce ?? 0) + 1, incremental: true }));
              }} placeholder={t('xterm.find')} accessibilityLabel={t('xterm.find')} autoCapitalize="none" autoCorrect={false} autoFocus returnKeyType="search" onSubmitEditing={() => search('next')} />
          <Text size="xs" className="min-w-12 text-center text-muted">
            {query && result ? (result.count ? `${result.index + 1}/${result.count}` : t('xterm.noMatches')) : ''}
          </Text>
          <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.findPrevious')} disabled={!query} onPress={() => search('previous')} icon={iconSource('chevron-up')} />
          <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.findNext')} disabled={!query} onPress={() => search('next')} icon={iconSource('chevron-down')} />
          <Button size="icon" variant="ghost" accessibilityLabel={t('xterm.closeFind')} onPress={() => { closeFind(); setBar('none'); }} icon={iconSource('close')} />
        </View>
      ) : null}
      {bar === 'cd' ? (
        <View className="flex-row items-center gap-1 border-b border-border px-2 py-1.5">
          <Input className="flex-1" value={path} onChangeText={setPath} accessibilityLabel={t('workbench.terminalPath')} autoCapitalize="none" autoCorrect={false} autoFocus returnKeyType="go" onSubmitEditing={() => {
                if (!path.trim()) return;
                send(cdCommand(path.trim()));
                setBar('none');
              }} />
          <Button size="icon" variant="ghost" accessibilityLabel={t('common.cancel')} onPress={() => setBar('none')} icon={iconSource('close')} />
        </View>
      ) : null}
      {progress ? (
        // OSC 9;4: a value fills its share; indeterminate, error and paused fill the bar.
        <View className="h-0.5 bg-surface" accessibilityRole="progressbar" accessibilityValue={progress.state === 3 ? undefined : { min: 0, max: 100, now: progress.value }}>
          <View className={`h-0.5 ${PROGRESS_COLORS[progress.state]}`} style={{ width: `${progress.state === 1 ? progress.value : 100}%` }} />
        </View>
      ) : null}
      {state.phase === 'exited' && state.exitCode !== null ? (
        <Text size="xs" className="px-3 pt-2 text-muted">{t('workbench.terminalExited', { code: state.exitCode })}</Text>
      ) : null}
      {state.phase === 'error' && state.error ? <Text size="xs" className="px-3 pt-2 text-destructive">{state.error}</Text> : null}
      <View className="flex-1 bg-background">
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
          cursorStyle={cursorStyle}
          onConfirmPaste={onConfirmPaste}
          paste={paste}
          onOutput={onOutput}
          onOsc={onOsc}
          onBell={onBell}
        />
      </View>
      <ScrollView horizontal keyboardShouldPersistTaps="always" className="max-h-12 border-t border-border" contentContainerClassName="items-center gap-1.5 px-2 py-1.5">
        <Button size="sm" variant={ctrl ? 'primary' : 'secondary'} accessibilityLabel={t('workbench.keyCtrl')} accessibilityState={{ selected: ctrl }} onPress={() => setCtrl((value) => !value)}>Ctrl</Button>
        {KEYS.map((key) => (
          <Button key={key.label} size="sm" variant="secondary" accessibilityLabel={t(key.a11y)} onPress={() => send(key.data)}>{key.label}</Button>
        ))}
        <Button size="sm" variant="secondary" disabled={state.phase !== 'running'} onPress={pasteClipboard}>{t('xterm.paste')}</Button>
        {canPasteImages ? (
          <Menu>
            <MenuButton size="icon" variant="secondary" accessibilityLabel={t('xterm.attachImage')} disabled={state.phase !== 'running' || uploading} loading={uploading} icon={iconSource('image')} />
            <MenuContent align="start" width={208}>
              <MenuItem icon={iconSource('images-outline')} onSelect={() => { void pasteImages(() => pickPhotos(IMAGE_PICK_LIMIT)); }}>{t('chat.attachPhotos')}</MenuItem>
              <MenuItem icon={iconSource('clipboard-outline')} onSelect={() => { void pasteImages(clipboardImage); }}>{t('chat.attachClipboard')}</MenuItem>
            </MenuContent>
          </Menu>
        ) : null}
        {/* Tapping the terminal keeps it focused, so the keyboard needs a way down. */}
        {keyboardShown ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('workbench.hideKeyboard')} onPress={() => void KeyboardController.dismiss()} icon={iconSource('keyboard-hide')} />
        ) : null}
      </ScrollView>
      <Dialog
        isOpen={pendingPaste !== null}
        onClose={closePaste}
        title={t('xterm.pasteConfirmTitle')}
        description={t('xterm.pasteConfirmDescription', { count: String((pendingPaste ?? '').split(/\r\n|\r|\n/).length) })}
        actions={(
          <>
            <Button variant="ghost" size="sm" onPress={closePaste}>{t('common.cancel')}</Button>
            <Button size="sm" onPress={() => {
              const accept = acceptPaste.current;
              closePaste();
              accept?.();
            }}>{t('xterm.pasteConfirm')}</Button>
          </>
        )}
      >
        <View className="max-h-48 rounded-xl bg-surface p-3">
          <ScrollView nestedScrollEnabled>
            <Text size="xs" className="font-mono text-muted">{(pendingPaste ?? '').slice(0, PASTE_PREVIEW_LENGTH)}</Text>
          </ScrollView>
        </View>
      </Dialog>
    </KeyboardAvoidingView>
  );
}
