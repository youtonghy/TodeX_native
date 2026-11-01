import type { TerminalStream } from '@todex/protocol/terminalStream';
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useThemeColors } from '../use-theme-colors';

export type TerminalViewProps = {
  stream: TerminalStream;
  onInput: (data: string) => void;
  onResize: (rows: number, cols: number) => void;
  /** The clear shortcut (Cmd+K, or Ctrl+Shift+K) on a hardware keyboard. */
  onClear?: () => void;
};

type PageMessage =
  | { type: 'ready'; rows: number; cols: number }
  | { type: 'input'; data: string }
  | { type: 'resize'; rows: number; cols: number }
  | { type: 'copy'; text: string }
  | { type: 'clear' };

function parsePageMessage(text: string): PageMessage | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object') return null;
    const message = value as Record<string, unknown>;
    if (message.type === 'input' && typeof message.data === 'string') return { type: 'input', data: message.data };
    if (message.type === 'copy' && typeof message.text === 'string') return { type: 'copy', text: message.text };
    if (message.type === 'clear') return { type: 'clear' };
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
export function useTerminalBridge({ stream, onInput, onResize, onClear }: TerminalViewProps, post: (message: string) => void) {
  const [background, foreground, cursor, selection] = useThemeColors(['background', 'foreground', 'primary', 'ring']);
  const ready = useRef(false);
  const unsubscribe = useRef<(() => void) | null>(null);
  const handlers = useRef({ onInput, onResize, onClear, post });
  useLayoutEffect(() => {
    handlers.current = { onInput, onResize, onClear, post };
  });
  const theme = JSON.stringify({ type: 'theme', theme: { background, foreground, cursor, selectionBackground: selection } });

  useEffect(() => {
    if (ready.current) handlers.current.post(theme);
  }, [theme]);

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
    if (message.type === 'ready') {
      ready.current = true;
      handlers.current.post(theme);
      connect();
    }
    handlers.current.onResize(message.rows, message.cols);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- connect reads refs and the current stream
  }, [theme, stream]);
}
