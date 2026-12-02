import { useImperativeHandle, useRef, type Ref } from 'react';
import { WebView } from 'react-native-webview';

/** `WebView`'s default `P = undefined` intersects its props down to `never` under strict TypeScript. */
type NoExtraProps = Record<never, never>;

export type BrowserWebViewHandle = {
  goBack: () => void;
  reload: () => void;
  inject: (script: string) => void;
};

export type BrowserWebViewProps = {
  handle: Ref<BrowserWebViewHandle>;
  /** A page of the loopback server, or a workspace HTML file loaded inline (its URL is `about:blank`). */
  page: { uri: string } | { html: string };
  /** `incognito`: see `PreviewServers.webStorage`. */
  fresh: boolean;
  /** The navigation guard; false keeps the WebView where it is. */
  shouldStart: (url: string, isTopFrame: boolean) => boolean;
  /** `window.open` / `target="_blank"` (iOS); the WebView itself never opens a window. */
  onOpenWindow: (url: string) => void;
  onNavigation: (state: { url: string; canGoBack: boolean; loading: boolean }) => void;
  onMessage: (data: string) => void;
  onLoadEnd: () => void;
};

/**
 * Runs before each frame's own scripts. react-native-webview does not answer WebKit's
 * motion and orientation permission request (it handles only camera and microphone), so
 * a page calling `DeviceMotionEvent.requestPermission()` or
 * `DeviceOrientationEvent.requestPermission()` got iOS's own prompt. Nothing in the tab
 * needs the phone's motion sensors: both calls answer `'denied'` without asking.
 */
const DENY_MOTION_SENSORS = `(function () {
  var deny = function () { return Promise.resolve('denied'); };
  [window.DeviceMotionEvent, window.DeviceOrientationEvent].forEach(function (E) {
    if (E && typeof E.requestPermission === 'function') {
      try { Object.defineProperty(E, 'requestPermission', { value: deny, writable: false, configurable: false }); } catch (e) {}
    }
  });
})();
true;`;

/** One Browser tab's page. Loaded by `browser-pane.tsx` only when react-native-webview's native module exists. */
export default function BrowserWebView({ handle, page, fresh, shouldStart, onOpenWindow, onNavigation, onMessage, onLoadEnd }: BrowserWebViewProps) {
  const webView = useRef<WebView<NoExtraProps>>(null);
  useImperativeHandle(handle, () => ({
    goBack: () => webView.current?.goBack(),
    reload: () => webView.current?.reload(),
    inject: (script: string) => webView.current?.injectJavaScript(script),
  }), []);
  return (
    <WebView<NoExtraProps>
      ref={webView}
      source={'html' in page ? { html: page.html, baseUrl: 'about:blank' } : { uri: page.uri }}
      // Every top-level load passes `shouldStart`; nothing is handed to other apps.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={(request) => shouldStart(request.url, request.isTopFrame ?? true)}
      onOpenWindow={(event) => onOpenWindow(event.nativeEvent.targetUrl)}
      onNavigationStateChange={(state) => onNavigation({ url: state.url, canGoBack: state.canGoBack, loading: state.loading })}
      onMessage={(event) => onMessage(event.nativeEvent.data)}
      onLoadEnd={onLoadEnd}
      injectedJavaScriptBeforeContentLoaded={DENY_MOTION_SENSORS}
      injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
      incognito={fresh}
      style={{ flex: 1, backgroundColor: 'transparent' }}
      javaScriptEnabled
      domStorageEnabled
      setSupportMultipleWindows={false}
      javaScriptCanOpenWindowsAutomatically={false}
      allowsBackForwardNavigationGestures
      allowFileAccess={false}
      allowFileAccessFromFileURLs={false}
      allowUniversalAccessFromFileURLs={false}
      geolocationEnabled={false}
      mediaCapturePermissionGrantType="deny"
      sharedCookiesEnabled={false}
      automaticallyAdjustContentInsets={false}
    />
  );
}
