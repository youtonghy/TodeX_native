import { useCallback, useRef } from 'react';
import { WebView } from 'react-native-webview';
import { TERMINAL_HTML } from '../../platform/terminal-html';
import { useTerminalBridge, type TerminalViewProps } from './terminal-bridge';

/** `WebView`'s default `P = undefined` intersects its props down to `never` under strict TypeScript. */
type NoExtraProps = Record<never, never>;

const SOURCE = { html: TERMINAL_HTML, baseUrl: 'about:blank' };
/** The page is inline; anything else it tries to load leaves the WebView. */
const ORIGINS = ['about:blank'];

/** xterm.js in a WebView, showing one terminal stream. Loaded by `terminal-view.tsx` only when the native module exists. */
export default function TerminalWebView(props: TerminalViewProps) {
  const webView = useRef<WebView<NoExtraProps>>(null);
  const post = useCallback((message: string) => webView.current?.postMessage(message), []);
  const onMessage = useTerminalBridge(props, post);
  return (
    <WebView<NoExtraProps>
      ref={webView}
      source={SOURCE}
      originWhitelist={ORIGINS}
      onShouldStartLoadWithRequest={(request) => request.url === 'about:blank'}
      onMessage={(event) => onMessage(event.nativeEvent.data)}
      style={{ flex: 1, backgroundColor: 'transparent' }}
      scrollEnabled={false}
      bounces={false}
      overScrollMode="never"
      keyboardDisplayRequiresUserAction={false}
      hideKeyboardAccessoryView
      automaticallyAdjustContentInsets={false}
      javaScriptEnabled
      setSupportMultipleWindows={false}
    />
  );
}
