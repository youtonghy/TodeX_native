import { isLocalTerminalHost } from '@todex/protocol/ssh';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useT, type MessageKey } from '../../i18n';
import { pickPhotos, readClipboard } from '../../platform/attachments';
import { terminals } from '../../session';
import { links } from '../../session/links';
import { terminalActivities, IDLE_ACTIVITY, type TerminalNotice } from '../../session/terminalActivity';
import { terminalImagePaste, uploadTerminalImages } from '../../session/terminalImages';
import type { AttachmentSource } from '../../session/uploads';
import { useTerminalCursorStyle, useTerminalFontSize } from '../../session/preferences';
import { useTerminalKeybar } from '../../session/terminalKeybar';
import { useStore } from '../../session/store';
import { IDLE_TERMINAL, terminalKey, type TerminalLaunch, type TerminalPhase } from '../../session/terminals';
import { iconSource } from '../icon';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Dialog } from '../dialog';
import type { TerminalFind, TerminalPaste } from './terminal-bridge';
import { applyTerminalModifiers, cdCommand } from './format';
import { TerminalKeybar } from './terminal-keybar';
import { TerminalView } from './terminal-view';
import { useTerminalKeyboard } from './use-terminal-keyboard';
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

type Bar = 'none' | 'find' | 'cd';

/** How much of a held paste the confirmation shows, as on the desktop. */
const PASTE_PREVIEW_LENGTH = 2000;

/** Images picked for one paste at most. */
const IMAGE_PICK_LIMIT = 8;

/** The bar's colour per OSC 9;4 state: value, error, indeterminate, paused. */
const PROGRESS_COLORS = { 1: 'bg-primary', 2: 'bg-destructive', 3: 'bg-muted', 4: 'bg-warning' } as const;

/**
 * One terminal tab: status and actions (find, change directory, stop,
 * restart, clear), the xterm view, and a customizable multi-row keybar.
 * A multi-line paste the shell would run line by line asks
 * first, as the desktop's `XtermTerminal` does.
 * Paths tapped in the output open through `onOpenPath`. The image key uploads
 * a picked or copied image to the backend machine and pastes its path, as
 * the desktop's image paste does. The tab's activity (`session/terminalActivity.ts`)
 * follows the output and the OSC sequences programs send: the directory,
 * running commands, progress, notices, clipboard writes and finished commands
 * out of sight. `useTerminalKeyboard` drives the keybar on the UI thread so it
 * rides cleanly above the soft keyboard wherever the pane sits (its own screen,
 * the phone's page sheet, or the column beside the chat) and refits xterm to
 * keep the prompt in view.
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
  const keybarConfig = useTerminalKeybar();
  const key = terminalKey(backendId, terminalId);
  const state = useStore(terminals.states, (all) => all[key] ?? IDLE_TERMINAL);
  const cwdReported = useStore(terminalActivities.state, (all) => (all[key] ?? IDLE_ACTIVITY).cwd);
  const progress = useStore(terminalActivities.state, (all) => (all[key] ?? IDLE_ACTIVITY).progress);
  const [uploading, setUploading] = useState(false);
  const [ctrl, setCtrl] = useState(false);
  const [alt, setAlt] = useState(false);
  const [blurNonce, setBlurNonce] = useState(0);
  const [bar, setBar] = useState<Bar>('none');
  const [query, setQuery] = useState('');
  const [find, setFind] = useState<TerminalFind | null>(null);
  const [result, setResult] = useState<{ index: number; count: number } | null>(null);
  const [path, setPath] = useState('');
  const [paste, setPaste] = useState<TerminalPaste | null>(null);
  // A multi-line paste waiting for the user, and what pastes it.
  const [pendingPaste, setPendingPaste] = useState<string | null>(null);
  const acceptPaste = useRef<(() => void) | null>(null);
  const stream = terminals.stream(backendId, terminalId);
  const { cwd, workspaceId, ssh } = launch;
  const sshHost = ssh?.host;
  const openedRef = useRef(false);
  const measuredSizeRef = useRef<{ rows: number; cols: number } | null>(null);

  useEffect(() => {
    const release = terminals.acquire(backendId, terminalId);
    return release;
  }, [backendId, terminalId]);

  const openWithSize = useCallback((rows: number, cols: number) => {
    if (openedRef.current) return;
    openedRef.current = true;
    terminals.open(backendId, terminalId, { cwd, workspaceId, rows, cols, ...(sshHost ? { ssh: { host: sshHost } } : {}) });
  }, [backendId, terminalId, cwd, workspaceId, sshHost]);

  useEffect(() => {
    openedRef.current = false;
    if (!autoOpen) return undefined;
    if (measuredSizeRef.current) {
      openWithSize(measuredSizeRef.current.rows, measuredSizeRef.current.cols);
      return undefined;
    }
    // Wait briefly for xterm's measured viewport size before starting the PTY so
    // the shell starts at the real geometry without an immediate SIGWINCH resize.
    const fallback = setTimeout(() => openWithSize(24, 80), 150);
    return () => clearTimeout(fallback);
  }, [autoOpen, openWithSize]);

  const send = useCallback((data: string) => terminals.input(backendId, terminalId, data), [backendId, terminalId]);
  const onInput = useCallback((data: string) => {
    if (!ctrl && !alt) {
      send(data);
      return;
    }
    setCtrl(false);
    setAlt(false);
    send(applyTerminalModifiers(data, { ctrl, alt }));
  }, [ctrl, alt, send]);
  const sendRaw = useCallback((data: string) => {
    if (ctrl) setCtrl(false);
    if (alt) setAlt(false);
    send(data);
  }, [ctrl, alt, send]);
  const onBlurTerminal = useCallback(() => setBlurNonce((value) => value + 1), []);
  const {
    paneRef,
    onPaneLayout,
    onKeybarLayout,
    terminalViewportStyle,
    keybarContainerStyle,
    keybarPointerEvents,
    keyboardOpen,
    dismissKeyboard,
  } = useTerminalKeyboard({
    visible,
    autoHide: keybarConfig.autoHideWhenKeyboardClosed,
    onBlurTerminal,
  });
  const onResize = useCallback((rows: number, cols: number) => {
    measuredSizeRef.current = { rows, cols };
    if (autoOpen && !openedRef.current) {
      openWithSize(rows, cols);
      return;
    }
    terminals.resize(backendId, terminalId, rows, cols);
  }, [autoOpen, backendId, openWithSize, terminalId]);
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
    <View ref={paneRef} onLayout={onPaneLayout} className="flex-1 overflow-hidden bg-background">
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
      <Animated.View style={terminalViewportStyle} className="flex-1 bg-background">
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
          blurNonce={blurNonce}
          onOutput={onOutput}
          onOsc={onOsc}
          onBell={onBell}
          visible={visible}
        />
      </Animated.View>
      <Animated.View style={keybarContainerStyle} onLayout={onKeybarLayout} pointerEvents={keybarPointerEvents}>
        <TerminalKeybar
          config={keybarConfig}
          ctrl={ctrl}
          alt={alt}
          onToggleCtrl={() => setCtrl((value) => !value)}
          onToggleAlt={() => setAlt((value) => !value)}
          onSendModified={onInput}
          onSendRaw={sendRaw}
          onPaste={pasteClipboard}
          onPickPhotos={() => { void pasteImages(() => pickPhotos(IMAGE_PICK_LIMIT)); }}
          onPickClipboardImage={() => { void pasteImages(clipboardImage); }}
          onClear={onClear}
          onToggleFind={() => toggle('find')}
          onHideKeyboard={dismissKeyboard}
          canPasteImages={canPasteImages}
          running={state.phase === 'running'}
          uploading={uploading}
          keyboardOpen={keyboardOpen}
        />
      </Animated.View>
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
    </View>
  );
}
