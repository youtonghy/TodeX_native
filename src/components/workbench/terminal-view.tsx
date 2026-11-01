import { Alert, Spinner } from 'heroui-native';
import { Suspense, lazy } from 'react';
import { TurboModuleRegistry, View } from 'react-native';
import { useT } from '../../i18n';
import type { TerminalViewProps } from './terminal-bridge';

/**
 * A development build made before react-native-webview was added has no
 * `RNCWebViewModule`, and importing the package then throws while the chat
 * screen loads. Load it only when the native module is there.
 */
const webViewAvailable = TurboModuleRegistry.get('RNCWebViewModule') != null;
const TerminalWebView = lazy(() => import('./terminal-webview'));

/** xterm.js in a WebView, showing one terminal stream. */
export function TerminalView(props: TerminalViewProps) {
  const t = useT();
  if (!webViewAvailable) {
    return (
      <View className="p-3">
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content><Alert.Description>{t('workbench.terminalNeedsRebuild')}</Alert.Description></Alert.Content>
        </Alert>
      </View>
    );
  }
  return (
    <Suspense fallback={<View className="flex-1 items-center justify-center"><Spinner /></View>}>
      <TerminalWebView {...props} />
    </Suspense>
  );
}
