import { isLoopbackUrl } from '@todex/protocol/loopback';

export type BrowserNavigation =
  /** Load it in place: a page of a running listener, `about:blank` or inline HTML. */
  | 'allow'
  /** A loopback address without a listener (a page linking another port): open it as a new target. */
  | 'open'
  /** Anything else: only loopback pages load at the top level, as on the desktop. */
  | 'refuse';

/**
 * The Browser tab's navigation guard (the desktop's `will-navigate` /
 * `setWindowOpenHandler` rules in `previewViews.ts`). Subframes are not
 * guarded there either: they load directly, like the desktop's non-loopback
 * requests.
 */
export function browserNavigation(url: string, isTopFrame: boolean, isLocalPage: (url: string) => boolean): BrowserNavigation {
  if (!isTopFrame) return 'allow';
  if (url === 'about:blank' || url.startsWith('data:text/html')) return 'allow';
  if (isLocalPage(url)) return 'allow';
  return isLoopbackUrl(url) ? 'open' : 'refuse';
}

/**
 * What the address bar takes: a full http(s) URL, or one without its scheme
 * (`localhost:5173`), which becomes `http://`. Throws the desktop's messages'
 * keys as `Error` messages for the caller to translate.
 */
export function parseAddress(input: string): URL {
  const trimmed = input.trim();
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('workbench.invalidUrl');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('workbench.httpOnly');
  if (!isLoopbackUrl(parsed)) throw new Error('workbench.loopbackOnly');
  return parsed;
}
