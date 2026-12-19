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
  /** While hidden, WebView bridge writes pause and resync once visible again. */
  visible?: boolean;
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
  { stream, onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, onConfirmPaste, find, fontSize, cursorStyle, paste, blurNonce, onOutput, onOsc, onBell, visible = true }: TerminalViewProps,
  post: (message: string) => void,
) {
  const [background, foreground, cursor, selection] = useThemeColors(['background', 'foreground', 'primary', 'border-strong']);
  const ready = useRef(false);
  const unsubscribe = useRef<(() => void) | null>(null);
  const visibleRef = useRef(visible);
  const pendingWrites = useRef('');
  const pendingReset = useRef(false);
  const flushFrame = useRef<number | null>(null);
  const handlers = useRef({ onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, onConfirmPaste, onOutput, onOsc, onBell, post });
  useLayoutEffect(() => {
    handlers.current = { onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, onConfirmPaste, onOutput, onOsc, onBell, post };
  });
  const settings = useRef({ find, fontSize, cursorStyle });
  useLayoutEffect(() => {
    settings.current = { find, fontSize, cursorStyle };
  });
  const themeObject = { background, foreground, cursor, selectionBackground: selection };
  const theme = JSON.stringify({ type: 'theme', theme: themeObject });
  const themeRef = useRef(themeObject);
  useLayoutEffect(() => {
    themeRef.current = themeObject;
  });

  const cancelFlush = () => {
    if (flushFrame.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(flushFrame.current);
    }
    flushFrame.current = null;
  };

  const flushPending = useCallback(() => {
    cancelFlush();
    if (!ready.current || !visibleRef.current) return;
    if (pendingReset.current) {
      pendingReset.current = false;
      pendingWrites.current = '';
      handlers.current.post(JSON.stringify({ type: 'reset', data: stream.snapshot() }));
      return;
    }
    if (pendingWrites.current) {
      const data = pendingWrites.current;
      pendingWrites.current = '';
      handlers.current.post(JSON.stringify({ type: 'write', data }));
    }
  }, [stream]);

  const scheduleFlush = useCallback(() => {
    if (!visibleRef.current) return;
    if (typeof requestAnimationFrame !== 'function') {
      flushPending();
      return;
    }
    if (flushFrame.current !== null) return;
    flushFrame.current = requestAnimationFrame(() => {
      flushFrame.current = null;
      flushPending();
    });
  }, [flushPending]);

  useLayoutEffect(() => {
    const wasVisible = visibleRef.current;
    visibleRef.current = visible;
    if (!wasVisible && visible && ready.current) {
      flushPending();
    } else if (!visible) {
      cancelFlush();
    }
  }, [visible, flushPending]);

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

  const subscribeStream = useCallback((sendInitialReset: boolean) => {
    unsubscribe.current?.();
    cancelFlush();
    pendingWrites.current = '';
    pendingReset.current = false;
    if (sendInitialReset) {
      if (visibleRef.current) handlers.current.post(JSON.stringify({ type: 'reset', data: stream.snapshot() }));
      else pendingReset.current = true;
    }
    unsubscribe.current = stream.subscribe((update) => {
      if (update.kind === 'reset') {
        pendingWrites.current = '';
        if (visibleRef.current) {
          cancelFlush();
          pendingReset.current = false;
          handlers.current.post(JSON.stringify({ type: 'reset', data: update.data }));
        } else {
          pendingReset.current = true;
        }
        return;
      }
      if (!update.data) return;
      handlers.current.onOutput?.();
      if (!pendingReset.current) {
        // Bound buffered hidden writes: if a hidden terminal emits a flood, fall back to snapshot reset on reveal.
        if (!visibleRef.current && pendingWrites.current.length + update.data.length > 64 * 1024) {
          pendingWrites.current = '';
          pendingReset.current = true;
          return;
        }
        pendingWrites.current += update.data;
      }
      scheduleFlush();
    });
  }, [scheduleFlush, stream]);

  // A new stream (the tab now shows another terminal) is replayed from its kept output.
  useEffect(() => {
    if (ready.current) subscribeStream(true);
    return () => {
      cancelFlush();
      unsubscribe.current?.();
      unsubscribe.current = null;
    };
  }, [stream, subscribeStream]);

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
      handlers.current.post(JSON.stringify({
        type: 'init',
        theme: themeRef.current,
        ...(settings.current.fontSize ? { fontSize: settings.current.fontSize } : {}),
        ...(settings.current.cursorStyle ? { cursorStyle: settings.current.cursorStyle } : {}),
        data: stream.snapshot(),
      }));
      subscribeStream(false);
    }
    handlers.current.onResize(message.rows, message.cols);
  }, [stream, subscribeStream]);
}
