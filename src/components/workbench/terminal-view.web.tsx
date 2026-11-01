import { useCallback, useEffect, useRef } from 'react';
import { TERMINAL_HTML } from '../../platform/terminal-html';
import { useTerminalBridge, type TerminalViewProps } from './terminal-bridge';

/** xterm.js in a sandboxed iframe on web, where `react-native-webview` has no implementation. */
export function TerminalView(props: TerminalViewProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const post = useCallback((message: string) => frame.current?.contentWindow?.postMessage(message, '*'), []);
  const onMessage = useTerminalBridge(props, post);
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      // Only this terminal's page; other frames post on the same window.
      if (event.source === frame.current?.contentWindow && typeof event.data === 'string') onMessage(event.data);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [onMessage]);
  return <iframe ref={frame} srcDoc={TERMINAL_HTML} sandbox="allow-scripts" title="terminal" style={{ flex: 1, border: 0, width: '100%', height: '100%' }} />;
}
