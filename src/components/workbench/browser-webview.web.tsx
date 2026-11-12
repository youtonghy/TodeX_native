import type { BrowserWebViewHandle, BrowserWebViewProps } from './browser-webview';

export type { BrowserWebViewHandle, BrowserWebViewProps };

/** Web has no loopback server, so the Browser tab is hidden there and this never renders. */
export default function BrowserWebView(_props: BrowserWebViewProps) {
  return null;
}
