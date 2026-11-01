import { Suspense, lazy } from 'react';
import { TurboModuleRegistry, View } from 'react-native';
import { Spinner } from '../ui/spinner';
import type { TerminalViewProps } from './terminal-bridge';
import { TerminalTextView } from './terminal-text-view';

/**
 * A development build made before react-native-webview was added has no
 * `RNCWebViewModule`, and importing the package then throws while the chat
 * screen loads. Load it only when the native module is there, and show the
 * terminal as plain text otherwise.
 */
const webViewAvailable = TurboModuleRegistry.get('RNCWebViewModule') != null;
const TerminalWebView = lazy(() => import('./terminal-webview'));

/** xterm.js in a WebView, showing one terminal stream. */
export function TerminalView(props: TerminalViewProps) {
  if (!webViewAvailable) return <TerminalTextView {...props} />;
  return (
    <Suspense fallback={<View className="flex-1 items-center justify-center"><Spinner /></View>}>
      <TerminalWebView {...props} />
    </Suspense>
  );
}
