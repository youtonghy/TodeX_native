import type { TerminalStream } from '@todex/protocol/terminalStream';
import { useThemeColor } from 'heroui-native';
import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export type TerminalViewProps = {
  stream: TerminalStream;
  onInput: (data: string) => void;
  onResize: (rows: number, cols: number) => void;
};

type PageMessage =
  | { type: 'ready'; rows: number; cols: number }
  | { type: 'input'; data: string }
  | { type: 'resize'; rows: number; cols: number };

function parsePageMessage(text: string): PageMessage | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object') return null;
    const message = value as Record<string, unknown>;
    if (message.type === 'input' && typeof message.data === 'string') return { type: 'input', data: message.data };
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
 * update; keystrokes and size changes come back. `post` delivers one JSON
 * message to the page (a WebView, or an iframe on web).
 */
export function useTerminalBridge({ stream, onInput, onResize }: TerminalViewProps, post: (message: string) => void) {
  const [background, foreground, accent, muted] = useThemeColor(['background', 'foreground', 'accent', 'muted']);
  const ready = useRef(false);
  const unsubscribe = useRef<(() => void) | null>(null);
  const handlers = useRef({ onInput, onResize, post });
  useLayoutEffect(() => {
    handlers.current = { onInput, onResize, post };
  });
  const theme = JSON.stringify({ type: 'theme', theme: { background, foreground, cursor: accent, selectionBackground: muted } });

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
    if (message.type === 'ready') {
      ready.current = true;
      handlers.current.post(theme);
      connect();
    }
    handlers.current.onResize(message.rows, message.cols);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- connect reads refs and the current stream
  }, [theme, stream]);
}
