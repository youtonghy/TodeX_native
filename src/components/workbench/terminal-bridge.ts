import { pasteNeedsConfirmation, sanitizePaste } from '@todex/protocol/terminalText';
import type { TerminalStream } from '@todex/protocol/terminalStream';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { TerminalCursorStyle } from '../../session/preferences';
import { useThemeColors } from '../use-theme-colors';

export type TerminalViewProps = {
  stream: TerminalStream;
  onInput: (data: string) => void;
  onResize: (rows: number, cols: number) => void;
  /** The clear shortcut (Cmd+K, or Ctrl+Shift+K) on a hardware keyboard. */
  onClear?: () => void;
  /** The program set the window title (OSC 0 / 2). */
  onTitle?: (title: string) => void;
  /** A path in the output was tapped (as printed: relative, `~/`, or with `:line`). */
  onOpenPath?: (path: string) => void;
  /** Find's current match (0-based, -1 for none) and match count. */
  onFindResult?: (index: number, count: number) => void;
  /** Find in the scrollback; a new `nonce` repeats the same query (next / previous). */
  find?: TerminalFind | null;
  fontSize?: number;
  cursorStyle?: TerminalCursorStyle;
  /**
   * A multi-line paste the shell would run line by line (no bracketed paste):
   * `accept` pastes it. Without this handler such a paste is dropped.
   */
  onConfirmPaste?: (text: string, accept: () => void) => void;
  /** Text the app pastes (its paste action), checked like a keyboard paste; a new `nonce` pastes again. */
  paste?: TerminalPaste | null;
  /** Increments when the host asks the terminal page to blur and dismiss the soft keyboard. */
  blurNonce?: number;
  /** Output arrived from the stream (not the kept output written again). */
  onOutput?: () => void;
  /** An OSC 7, 9, 52, 133 or 777 sequence as the program sent it; `replay` when it came from kept output written again. */
  onOsc?: (ident: number, data: string, replay: boolean) => void;
  onBell?: () => void;
};

export type TerminalPaste = { text: string; nonce: number };

/** A find request; `incremental` (while typing) extends the current match instead of moving on. */
export type TerminalFind = { query: string; direction: 'next' | 'previous'; nonce: number; incremental?: boolean };

type PageMessage =
  | { type: 'ready'; rows: number; cols: number }
  | { type: 'input'; data: string }
  | { type: 'resize'; rows: number; cols: number }
  | { type: 'copy'; text: string }
  | { type: 'clear' }
  | { type: 'title'; title: string }
  | { type: 'openPath'; path: string }
  | { type: 'openUrl'; url: string }
  | { type: 'findResult'; index: number; count: number }
  | { type: 'paste'; text: string; bracketed: boolean }
  | { type: 'osc'; ident: number; data: string; replay: boolean }
  | { type: 'bell' };

function parsePageMessage(text: string): PageMessage | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object') return null;
    const message = value as Record<string, unknown>;
    if (message.type === 'input' && typeof message.data === 'string') return { type: 'input', data: message.data };
    if (message.type === 'copy' && typeof message.text === 'string') return { type: 'copy', text: message.text };
    if (message.type === 'clear') return { type: 'clear' };
    if (message.type === 'bell') return { type: 'bell' };
    if (message.type === 'osc' && typeof message.ident === 'number' && typeof message.data === 'string') {
      return { type: 'osc', ident: message.ident, data: message.data, replay: message.replay === true };
    }
    if (message.type === 'title' && typeof message.title === 'string') return { type: 'title', title: message.title };
    if (message.type === 'openPath' && typeof message.path === 'string') return { type: 'openPath', path: message.path };
    if (message.type === 'openUrl' && typeof message.url === 'string') return { type: 'openUrl', url: message.url };
    if (message.type === 'paste' && typeof message.text === 'string') return { type: 'paste', text: message.text, bracketed: message.bracketed === true };
    if (message.type === 'findResult' && typeof message.index === 'number' && typeof message.count === 'number') {
      return { type: 'findResult', index: message.index, count: message.count };
    }
    if ((message.type === 'ready' || message.type === 'resize') && typeof message.rows === 'number' && typeof message.cols === 'number') {
      return { type: message.type, rows: message.rows, cols: message.cols };
    }
  } catch {
    // Not one of the terminal page's messages.
  }
  return null;
}

/**
 * Connects the xterm page (`platform/terminal-html.ts`) to a terminal stream:
 * once the page is ready it gets the theme and the kept output, then every
 * update; keystrokes, size changes and the hardware keyboard's copy and
 * clear shortcuts come back, and pastes, which are sanitized and, when
 * multi-line without bracketed paste, confirmed through `onConfirmPaste`. `post` delivers one JSON
 * message to the page (a WebView, or an iframe on web).
 */
export function useTerminalBridge(
  { stream, onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, onConfirmPaste, find, fontSize, cursorStyle, paste, blurNonce, onOutput, onOsc, onBell }: TerminalViewProps,
  post: (message: string) => void,
) {
  const [background, foreground, cursor, selection] = useThemeColors(['background', 'foreground', 'primary', 'border-strong']);
  const ready = useRef(false);
  const unsubscribe = useRef<(() => void) | null>(null);
  const handlers = useRef({ onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, onConfirmPaste, onOutput, onOsc, onBell, post });
  useLayoutEffect(() => {
    handlers.current = { onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, onConfirmPaste, onOutput, onOsc, onBell, post };
  });
  const settings = useRef({ find, fontSize, cursorStyle });
  useLayoutEffect(() => {
    settings.current = { find, fontSize, cursorStyle };
  });
  const theme = JSON.stringify({ type: 'theme', theme: { background, foreground, cursor, selectionBackground: selection } });

  useEffect(() => {
    if (ready.current) handlers.current.post(theme);
  }, [theme]);
  useEffect(() => {
    if (ready.current && fontSize) handlers.current.post(JSON.stringify({ type: 'fontSize', size: fontSize }));
  }, [fontSize]);
  useEffect(() => {
    if (ready.current && cursorStyle) handlers.current.post(JSON.stringify({ type: 'cursorStyle', style: cursorStyle }));
  }, [cursorStyle]);
  useEffect(() => {
    if (ready.current && paste) handlers.current.post(JSON.stringify({ type: 'offerPaste', text: paste.text }));
  }, [paste]);
  useEffect(() => {
    if (ready.current && blurNonce) handlers.current.post(JSON.stringify({ type: 'blur' }));
  }, [blurNonce]);
  useEffect(() => {
    if (ready.current && find) handlers.current.post(JSON.stringify({ type: 'find', query: find.query, direction: find.direction, incremental: find.incremental === true }));
  }, [find]);

  // A new stream (the tab now shows another terminal) is replayed from its kept output.
  useEffect(() => {
    if (ready.current) connect();
    return () => {
      unsubscribe.current?.();
      unsubscribe.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- connect reads the current stream
  }, [stream]);

  function connect() {
    unsubscribe.current?.();
    handlers.current.post(JSON.stringify({ type: 'reset', data: stream.snapshot() }));
    unsubscribe.current = stream.subscribe((update) => {
      handlers.current.post(JSON.stringify({ type: update.kind === 'reset' ? 'reset' : 'write', data: update.data }));
      if (update.kind !== 'reset' && update.data) handlers.current.onOutput?.();
    });
  }

  return useCallback((text: string) => {
    const message = parsePageMessage(text);
    if (!message) return;
    if (message.type === 'input') {
      handlers.current.onInput(message.data);
      return;
    }
    if (message.type === 'copy') {
      Clipboard.setStringAsync(message.text).catch((error: unknown) => console.warn('terminal copy failed', error));
      return;
    }
    if (message.type === 'clear') {
      handlers.current.onClear?.();
      return;
    }
    if (message.type === 'osc') {
      handlers.current.onOsc?.(message.ident, message.data, message.replay);
      return;
    }
    if (message.type === 'bell') {
      handlers.current.onBell?.();
      return;
    }
    if (message.type === 'title') {
      handlers.current.onTitle?.(message.title);
      return;
    }
    if (message.type === 'openPath') {
      handlers.current.onOpenPath?.(message.path);
      return;
    }
    if (message.type === 'openUrl') {
      // The page found it in the output; only web addresses leave the app.
      if (/^https?:\/\//i.test(message.url)) void WebBrowser.openBrowserAsync(message.url);
      return;
    }
    if (message.type === 'paste') {
      // The desktop's XtermTerminal: control characters never reach the
      // shell, and a paste it would run line by line asks first.
      const text = sanitizePaste(message.text);
      const accept = () => handlers.current.post(JSON.stringify({ type: 'paste', text }));
      if (!pasteNeedsConfirmation(message.text, message.bracketed)) accept();
      else handlers.current.onConfirmPaste?.(message.text, accept);
      return;
    }
    if (message.type === 'findResult') {
      handlers.current.onFindResult?.(message.index, message.count);
      return;
    }
    if (message.type === 'ready') {
      ready.current = true;
      handlers.current.post(theme);
      if (settings.current.fontSize) handlers.current.post(JSON.stringify({ type: 'fontSize', size: settings.current.fontSize }));
      if (settings.current.cursorStyle) handlers.current.post(JSON.stringify({ type: 'cursorStyle', style: settings.current.cursorStyle }));
      connect();
    }
    handlers.current.onResize(message.rows, message.cols);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- connect reads refs and the current stream
  }, [theme, stream]);
}
