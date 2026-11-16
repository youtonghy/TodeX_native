import type { TerminalStream } from '@todex/protocol/terminalStream';
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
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
};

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
  | { type: 'findResult'; index: number; count: number };

function parsePageMessage(text: string): PageMessage | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object') return null;
    const message = value as Record<string, unknown>;
    if (message.type === 'input' && typeof message.data === 'string') return { type: 'input', data: message.data };
    if (message.type === 'copy' && typeof message.text === 'string') return { type: 'copy', text: message.text };
    if (message.type === 'clear') return { type: 'clear' };
    if (message.type === 'title' && typeof message.title === 'string') return { type: 'title', title: message.title };
    if (message.type === 'openPath' && typeof message.path === 'string') return { type: 'openPath', path: message.path };
    if (message.type === 'openUrl' && typeof message.url === 'string') return { type: 'openUrl', url: message.url };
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
 * clear shortcuts come back. `post` delivers one JSON
 * message to the page (a WebView, or an iframe on web).
 */
export function useTerminalBridge(
  { stream, onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, find, fontSize }: TerminalViewProps,
  post: (message: string) => void,
) {
  const [background, foreground, cursor, selection] = useThemeColors(['background', 'foreground', 'primary', 'border-strong']);
  const ready = useRef(false);
  const unsubscribe = useRef<(() => void) | null>(null);
  const handlers = useRef({ onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, post });
  useLayoutEffect(() => {
    handlers.current = { onInput, onResize, onClear, onTitle, onOpenPath, onFindResult, post };
  });
  const settings = useRef({ find, fontSize });
  useLayoutEffect(() => {
    settings.current = { find, fontSize };
  });
  const theme = JSON.stringify({ type: 'theme', theme: { background, foreground, cursor, selectionBackground: selection } });

  useEffect(() => {
    if (ready.current) handlers.current.post(theme);
  }, [theme]);
  useEffect(() => {
    if (ready.current && fontSize) handlers.current.post(JSON.stringify({ type: 'fontSize', size: fontSize }));
  }, [fontSize]);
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
    if (message.type === 'findResult') {
      handlers.current.onFindResult?.(message.index, message.count);
      return;
    }
    if (message.type === 'ready') {
      ready.current = true;
      handlers.current.post(theme);
      if (settings.current.fontSize) handlers.current.post(JSON.stringify({ type: 'fontSize', size: settings.current.fontSize }));
      connect();
    }
    handlers.current.onResize(message.rows, message.cols);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- connect reads refs and the current stream
  }, [theme, stream]);
}
