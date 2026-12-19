import {
  BROWSER_PROXY_MAX_IN_FLIGHT,
  browserProxyFailure,
  browserProxyHasBody,
  browserProxyRequestHeaders,
  browserProxyTransportRequest,
  parseBrowserProxyResponseHead,
  type BrowserProxyHeader,
} from '@todex/protocol/browserProxy';
import { isLoopbackHostname, isLoopbackUrl } from '@todex/protocol/loopback';
import type { SecureRequest, SecureStreamResponse } from '@todex/protocol/secureTransport';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { PreviewServer, type PreviewServerNative, type PreviewServerRequestEvent } from '../../modules/preview-server';
import { t } from '../i18n';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { links } from './links';
import { createStore, type Store } from './store';

/**
 * The Browser tab's loopback server. A page served on the backend host
 * (`http://localhost:5173`) loads in a WebView from an HTTP listener on this
 * device's loopback, and every request that reaches the listener is
 * forwarded through the backend's `POST /v2/browser/proxy` over the sealed
 * link, the way the desktop's `PreviewProxy` (`src/main/previewProxy.ts`)
 * intercepts its preview session.
 *
 * One listener per backend and target port, on the same port number as the
 * target when it is free (absolute URLs, Origin and Host checks keep
 * working), else on any free port (`moved`). Listeners run only while a
 * Browser tab that needs them is shown and the app is in the foreground.
 *
 * While a listener runs, any app on the device could connect to it and reach
 * the backend's loopback with this device's identity. So:
 * - every request must carry the session cookie, which only the WebView gets:
 *   it first loads a bootstrap URL carrying a random token that sets the
 *   cookie (HttpOnly) and redirects; the token changes whenever listening
 *   starts again, and the cookie is stripped before forwarding;
 * - the Host header must name a loopback host with the listener's own port
 *   (DNS rebinding);
 * - requests sent without credentials (a cross-origin `fetch` in its default
 *   mode) are refused, which is the price of the cookie.
 * Cookies are not port-scoped: an app holding a loopback port the page
 * requests directly (a `moved` target, a port without a listener) receives
 * the cookie with those requests.
 */

export type PreviewScheme = 'http' | 'https';
export type PreviewPort = { port: number; scheme: PreviewScheme };

export type PreviewListenerPhase = 'starting' | 'running' | 'failed';

export type PreviewListener = {
  backendId: string;
  /** The port on the backend host. */
  targetPort: number;
  targetScheme: PreviewScheme;
  phase: PreviewListenerPhase;
  /** The port on this device (0 until running). */
  localPort: number;
  /** Also listening on ::1. */
  ipv6: boolean;
  /** The target's port was taken here, so the listener uses another one. */
  moved: boolean;
  /** Bumped on every start; a page loaded through an older one must load again. */
  generation: number;
  error: string;
};

/** What the forwarder needs from a backend's link. */
export type PreviewLink = {
  fetchStream?: (request: SecureRequest) => Promise<SecureStreamResponse>;
};

export type AppStateSource = {
  readonly currentState: AppStateStatus | string | null | undefined;
  addEventListener: (type: 'change', listener: (state: AppStateStatus) => void) => { remove: () => void };
};

export type PreviewServersDeps = {
  native: PreviewServerNative | null;
  link: (backendId: string) => PreviewLink | undefined;
  kv?: KeyValueStore;
  randomToken?: () => string;
  platform?: string;
};

/**
 * `shared`: the WebView's one persistent store (cookies, storage, cache).
 * `fresh`: `incognito`, which on iOS gives the WebView a store of its own that
 * nothing keeps, and on Android empties the shared cookie jar and cache first.
 */
export type PreviewWebStorage = 'shared' | 'fresh';

export const PREVIEW_COOKIE = '__todex_preview';
export const PREVIEW_BOOTSTRAP_PATH = '/__todex/preview-bootstrap';
const EXTRA_PORTS_KEY = 'preview.extraPorts.v1';
const STORE_BACKEND_KEY = 'preview.storeBackend.v1';
const MAX_EXTRA_PORTS = 8;

type Entry = PreviewListener & {
  key: string;
  serverId: string;
  /** Start or stop in progress; the next sync waits for it. */
  busy: Promise<void> | null;
};

const listenerKey = (backendId: string, port: number) => `${backendId}\n${port}`;

function randomHex(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** A valid TCP port number, or null. */
export function parsePort(value: string | number): number | null {
  const port = typeof value === 'number' ? value : /^\d{1,5}$/.test(value.trim()) ? Number(value.trim()) : Number.NaN;
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

/** The port a loopback URL names, its scheme's default when it names none. */
export function urlPort(url: URL): number {
  return url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
}

function header(headers: readonly BrowserProxyHeader[], name: string): string | undefined {
  return headers.find(([key]) => key.toLowerCase() === name)?.[1];
}

/** The `cookie` header without the session cookie, and whether that held `token`. */
export function splitSessionCookie(value: string | undefined, token: string): { authorized: boolean; rest: string } {
  let authorized = false;
  const rest: string[] = [];
  for (const part of (value ?? '').split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf('=');
    const name = separator < 0 ? trimmed : trimmed.slice(0, separator);
    if (name === PREVIEW_COOKIE) {
      if (token && sameText(trimmed.slice(separator + 1), token)) authorized = true;
      continue;
    }
    rest.push(trimmed);
  }
  return { authorized, rest: rest.join('; ') };
}

/** Compares without stopping at the first difference. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let index = 0; index < a.length; index += 1) diff |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return diff === 0;
}

/** The hostname of a `Host` header when it names a loopback host on `port`; null otherwise. */
export function loopbackHostFor(value: string | undefined, port: number): string | null {
  if (!value) return null;
  const match = /^(\[[0-9a-fA-F:.]+\]|[^:[\]]+):(\d{1,5})$/.exec(value.trim());
  if (!match || Number(match[2]) !== port) return null;
  const hostname = match[1].toLowerCase();
  return isLoopbackHostname(hostname) ? hostname : null;
}

function textResponse(status: number, text: string): { status: number; headers: BrowserProxyHeader[]; body: Uint8Array } {
  const body = new TextEncoder().encode(text);
  return {
    status,
    headers: [['content-type', 'text/plain; charset=utf-8'], ['cache-control', 'no-store'], ['content-length', String(body.length)]],
    body,
  };
}

async function collectText(body: AsyncIterable<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  for await (const chunk of body) text += decoder.decode(chunk, { stream: true });
  return text + decoder.decode();
}

/** Reads a body to its end so the transport wipes its keys; errors do not matter here. */
function drain(body: AsyncIterable<Uint8Array>): void {
  void (async () => {
    const iterator = body[Symbol.asyncIterator]();
    while (!(await iterator.next()).done) {
      // Discarded.
    }
  })().catch(() => undefined);
}

export class PreviewServers {
  /** Listeners by `backendId\nport`. */
  readonly listeners: Store<Record<string, PreviewListener>> = createStore<Record<string, PreviewListener>>({});
  /** Extra target ports per backend, for pages that call other loopback ports. */
  readonly extraPorts: Store<Record<string, number[]>> = createStore<Record<string, number[]>>({});
  private readonly entries = new Map<string, Entry>();
  private readonly byServerId = new Map<string, Entry>();
  private readonly owners = new Map<string, { backendId: string; ports: PreviewPort[] }>();
  private readonly pending = new Map<string, AbortController>();
  private readonly slots = new Map<string, { inFlight: number; waiting: (() => void)[] }>();
  private storeOwner: string | null | undefined = undefined;
  private readonly kv: KeyValueStore;
  private readonly randomToken: () => string;
  private readonly platform: string;
  private foreground = true;
  private token = '';
  private sequence = 0;
  private extraPortsLoaded: Promise<void> | null = null;
  private detach: (() => void) | null = null;

  constructor(private readonly deps: PreviewServersDeps) {
    this.kv = deps.kv ?? keyValueStore;
    this.randomToken = deps.randomToken ?? randomHex;
    this.platform = deps.platform ?? Platform.OS;
  }

  /** False in a build without the native module (and on web): the Browser tab is hidden. */
  get available(): boolean {
    return this.deps.native !== null;
  }

  /**
   * Follows the native server's events and the app's foreground state;
   * returns a stop function. The first `retain` attaches on its own.
   */
  attach(appState: AppStateSource = AppState): () => void {
    const native = this.deps.native;
    if (!native) return () => undefined;
    this.detach?.();
    this.foreground = appState.currentState !== 'background';
    const requests = native.addListener('onRequest', (event) => { void this.handle(event); });
    const closes = native.addListener('onClose', (event) => this.pending.get(event.requestId)?.abort());
    const subscription = appState.addEventListener('change', (state) => {
      // 'inactive' (the app switcher, a system sheet) keeps listening.
      if (state === 'active' || state === 'background') {
        this.foreground = state === 'active';
        this.sync();
      }
    });
    this.sync();
    const detach = () => {
      if (this.detach !== detach) return;
      this.detach = null;
      requests.remove();
      closes.remove();
      subscription.remove();
      this.owners.clear();
      this.sync();
    };
    this.detach = detach;
    return detach;
  }

  /**
   * A shown Browser tab (`owner`) needs listeners for these target ports of
   * `backendId`; a later call replaces its set.
   */
  retain(owner: string, backendId: string, ports: readonly PreviewPort[]): void {
    if (!this.detach) this.attach();
    const unique = new Map<number, PreviewPort>();
    for (const entry of ports) if (parsePort(entry.port) !== null) unique.set(entry.port, entry);
    this.owners.set(owner, { backendId, ports: [...unique.values()] });
    this.sync();
  }

  /** The tab is hidden or closed: listeners nobody else needs stop. */
  release(owner: string): void {
    if (this.owners.delete(owner)) this.sync();
  }

  listener(backendId: string, port: number): PreviewListener | undefined {
    return this.listeners.get()[listenerKey(backendId, port)];
  }

  /** The URL the WebView loads for a target URL, or null while its listener is not running. */
  localUrl(backendId: string, target: string): string | null {
    let url: URL;
    try {
      url = new URL(target);
    } catch {
      return null;
    }
    if (!isLoopbackUrl(url)) return null;
    const listener = this.listener(backendId, urlPort(url));
    if (listener?.phase !== 'running') return null;
    url.protocol = 'http:';
    url.port = String(listener.localPort);
    return url.toString();
  }

  /** The target URL a WebView URL stands for (the address bar shows it); null for other URLs. */
  targetUrl(backendId: string, local: string): string | null {
    let url: URL;
    try {
      url = new URL(local);
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' || !isLoopbackUrl(url)) return null;
    const localPort = urlPort(url);
    const listener = Object.values(this.listeners.get())
      .find((entry) => entry.backendId === backendId && entry.phase === 'running' && entry.localPort === localPort);
    if (!listener) return null;
    url.protocol = `${listener.targetScheme}:`;
    url.port = String(listener.targetPort);
    return url.toString();
  }

  /**
   * The first URL to load for a target URL: a chain of bootstrap redirects
   * that sets the session cookie on every loopback host name the listener
   * answers (a page on `localhost` may load from `127.0.0.1`), ending at the
   * page. Null while the listener is not running.
   */
  bootstrapUrl(backendId: string, target: string): string | null {
    const local = this.localUrl(backendId, target);
    if (!local || !this.token) return null;
    const url = new URL(local);
    const listener = this.listener(backendId, urlPort(new URL(target)));
    if (!listener) return null;
    const hosts = ['127.0.0.1', 'localhost', ...(listener.ipv6 ? ['[::1]'] : [])].filter((host) => host !== url.hostname);
    let next = local;
    for (const host of [...hosts, url.hostname]) {
      next = `http://${host}:${listener.localPort}${PREVIEW_BOOTSTRAP_PATH}?token=${encodeURIComponent(this.token)}&next=${encodeURIComponent(next)}`;
    }
    return next;
  }

  /** Whether the WebView may load `url` at the top level for this backend: a running listener's page. */
  isLocalPage(backendId: string, url: string): boolean {
    return this.targetUrl(backendId, url) !== null;
  }

  /**
   * Which store a Browser tab of `backendId` loads with. react-native-webview
   * has a single persistent store, so pages of one backend's
   * `localhost:3000` would see the cookies and storage another backend's
   * left there (the desktop keeps a partition per backend). The store
   * belongs to one backend at a time; another backend's tabs start `fresh`.
   * On Android that empties the jar, which then belongs to the new backend;
   * on iOS the store keeps its owner and the other backend's tabs keep
   * nothing between loads.
   */
  async webStorage(backendId: string): Promise<PreviewWebStorage> {
    if (this.storeOwner === undefined) {
      const stored = await this.kv.getJson(STORE_BACKEND_KEY).catch(() => null);
      this.storeOwner = typeof stored === 'string' ? stored : null;
    }
    const owner = this.storeOwner;
    if (owner === backendId) return 'shared';
    const claim = () => {
      this.storeOwner = backendId;
      return this.kv.setJson(STORE_BACKEND_KEY, backendId).catch(() => {
        // Unrecorded, the next tab starts fresh again: safe, only slower.
      });
    };
    if (typeof owner !== 'string') {
      await claim();
      return 'shared';
    }
    if (this.platform === 'android') await claim();
    return 'fresh';
  }

  /** Loads the remembered extra ports once. */
  hydrateExtraPorts(): Promise<void> {
    this.extraPortsLoaded ??= this.kv.getJson(EXTRA_PORTS_KEY).catch(() => null).then((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const stored: Record<string, number[]> = {};
      for (const [backendId, ports] of Object.entries(value)) {
        if (!Array.isArray(ports)) continue;
        const valid = ports.filter((port): port is number => typeof port === 'number' && parsePort(port) !== null);
        if (valid.length) stored[backendId] = [...new Set(valid)].slice(0, MAX_EXTRA_PORTS);
      }
      // Ports changed before the stored ones arrived win.
      this.extraPorts.set((current) => ({ ...stored, ...current }));
    });
    return this.extraPortsLoaded;
  }

  setExtraPorts(backendId: string, ports: readonly number[]): void {
    const valid = [...new Set(ports.filter((port) => parsePort(port) !== null))].slice(0, MAX_EXTRA_PORTS);
    this.extraPorts.set(({ [backendId]: _previous, ...rest }) => (valid.length ? { ...rest, [backendId]: valid } : rest));
    void this.kv.setJson(EXTRA_PORTS_KEY, this.extraPorts.get()).catch(() => {
      // Not remembering them only costs typing them again.
    });
  }

  /** Starts the wanted listeners and stops the others. */
  private sync(): void {
    const wanted = new Map<string, { backendId: string; port: PreviewPort }>();
    if (this.foreground) {
      for (const { backendId, ports } of this.owners.values()) {
        for (const port of ports) wanted.set(listenerKey(backendId, port.port), { backendId, port });
      }
    }
    for (const [key, entry] of this.entries) {
      if (!wanted.has(key)) void this.stopEntry(entry);
    }
    for (const [key, { backendId, port }] of wanted) {
      const entry = this.entries.get(key);
      if (!entry) {
        void this.startEntry(key, backendId, port);
      } else if (entry.targetScheme !== port.scheme) {
        entry.targetScheme = port.scheme;
        this.publish(entry);
      } else if (entry.phase === 'failed' && !entry.busy) {
        void this.startEntry(key, backendId, port);
      }
    }
  }

  private isWanted(key: string): boolean {
    if (!this.foreground) return false;
    for (const { backendId, ports } of this.owners.values()) {
      if (ports.some((port) => listenerKey(backendId, port.port) === key)) return true;
    }
    return false;
  }

  private async startEntry(key: string, backendId: string, port: PreviewPort): Promise<void> {
    const native = this.deps.native;
    if (!native) return;
    const previous = this.entries.get(key);
    const entry: Entry = {
      key,
      backendId,
      targetPort: port.port,
      targetScheme: port.scheme,
      phase: 'starting',
      localPort: 0,
      ipv6: false,
      moved: false,
      generation: (previous?.generation ?? 0) + 1,
      error: '',
      serverId: `preview-${(this.sequence += 1)}`,
      busy: null,
    };
    // Listening again after none was (or started) gets a new token.
    if (![...this.entries.values()].some((other) => other.key !== key && other.phase !== 'failed')) this.token = this.randomToken();
    if (previous) this.byServerId.delete(previous.serverId);
    this.entries.set(key, entry);
    this.byServerId.set(entry.serverId, entry);
    this.publish(entry);
    const run = (async () => {
      try {
        let started;
        try {
          started = await native.start(entry.serverId, port.port);
        } catch {
          // Taken here (or not allowed, below 1024 on Android): any free port.
          started = await native.start(entry.serverId, 0);
          entry.moved = true;
        }
        entry.localPort = started.port;
        entry.ipv6 = started.ipv6;
        entry.moved = started.port !== port.port;
        entry.phase = 'running';
      } catch (error) {
        entry.phase = 'failed';
        entry.error = error instanceof Error ? error.message : String(error);
      }
    })();
    entry.busy = run;
    await run;
    entry.busy = null;
    if (this.entries.get(key) !== entry) return;
    if (!this.isWanted(key)) {
      await this.stopEntry(entry);
      return;
    }
    this.publish(entry);
  }

  private async stopEntry(entry: Entry): Promise<void> {
    if (this.entries.get(entry.key) === entry) {
      this.entries.delete(entry.key);
      this.listeners.set(({ [entry.key]: _removed, ...rest }) => rest);
    }
    if (entry.busy) await entry.busy;
    this.byServerId.delete(entry.serverId);
    if (entry.phase === 'running') {
      entry.phase = 'failed';
      await this.deps.native?.stop(entry.serverId).catch(() => undefined);
    }
  }

  private publish(entry: Entry): void {
    if (this.entries.get(entry.key) !== entry) return;
    const { key, serverId: _serverId, busy: _busy, ...listener } = entry;
    this.listeners.set((all) => ({ ...all, [key]: listener }));
  }

  private async reply(requestId: string, response: { status: number; headers: BrowserProxyHeader[]; body: Uint8Array }): Promise<void> {
    const native = this.deps.native;
    if (!native) return;
    await native.respondHead(requestId, response.status, response.headers);
    if (response.body.length) await native.write(requestId, response.body);
    await native.end(requestId);
  }

  private async handle(event: PreviewServerRequestEvent): Promise<void> {
    const native = this.deps.native;
    if (!native) return;
    const { requestId } = event;
    try {
      const entry = this.byServerId.get(event.serverId);
      if (!entry || entry.phase !== 'running') {
        await this.reply(requestId, textResponse(503, t('preview.notListening')));
        return;
      }
      const hostname = loopbackHostFor(header(event.headers, 'host'), entry.localPort);
      if (!hostname) {
        await this.reply(requestId, textResponse(403, t('preview.forbidden')));
        return;
      }
      let target: URL;
      try {
        target = new URL(event.target, `http://${hostname}:${entry.localPort}`);
      } catch {
        await this.reply(requestId, textResponse(400, 'Bad request'));
        return;
      }
      if (target.pathname === PREVIEW_BOOTSTRAP_PATH) {
        await this.reply(requestId, this.bootstrap(entry, target.searchParams));
        return;
      }
      const cookies = splitSessionCookie(header(event.headers, 'cookie'), this.token);
      if (!cookies.authorized) {
        await this.reply(requestId, textResponse(403, t('preview.forbidden')));
        return;
      }
      await this.forward(entry, event, hostname, `${target.pathname}${target.search}`, cookies.rest);
    } catch {
      // The connection is gone or the native server stopped; nothing to answer.
      await native.abort(requestId).catch(() => undefined);
    }
  }

  /** Sets the session cookie for this host and sends the WebView on to `next`. */
  private bootstrap(entry: Entry, params: URLSearchParams): { status: number; headers: BrowserProxyHeader[]; body: Uint8Array } {
    const token = params.get('token') ?? '';
    const next = params.get('next') ?? '';
    if (!this.token || !sameText(token, this.token) || !this.isBootstrapNext(entry.backendId, next)) {
      return textResponse(403, t('preview.forbidden'));
    }
    return {
      status: 302,
      headers: [
        ['set-cookie', `${PREVIEW_COOKIE}=${this.token}; Path=/; HttpOnly; SameSite=Lax`],
        ['location', next],
        ['cache-control', 'no-store'],
        ['content-length', '0'],
      ],
      body: new Uint8Array(),
    };
  }

  private isBootstrapNext(backendId: string, next: string): boolean {
    if (!isLoopbackUrl(next)) return false;
    const url = new URL(next);
    // A link of the chain (checked again when it is loaded), or the page.
    if (url.pathname === PREVIEW_BOOTSTRAP_PATH) return url.protocol === 'http:' && this.isLocalPage(backendId, `http://${url.host}/`);
    return this.isLocalPage(backendId, next);
  }

  private async forward(entry: Entry, event: PreviewServerRequestEvent, hostname: string, path: string, cookie: string): Promise<void> {
    const native = this.deps.native;
    if (!native) return;
    const { requestId } = event;
    const display = `${hostname}:${entry.targetPort}`;
    const controller = new AbortController();
    this.pending.set(requestId, controller);
    let headSent = false;
    try {
      const link = this.deps.link(entry.backendId);
      if (!link?.fetchStream) {
        await this.reply(requestId, textResponse(502, t('preview.forwardFailed', { target: display, reason: t('history.notConnected') })));
        return;
      }
      const body = event.bodyLength > 0 ? await native.takeBody(requestId) : null;
      const headers = this.requestHeaders(entry.backendId, event.headers, cookie);
      const url = `${entry.targetScheme}://${hostname}:${entry.targetPort}${path}`;
      await this.acquireSlot(entry.backendId, controller.signal);
      let response: SecureStreamResponse;
      try {
        // The backend frees its slot once the head is out, so the body may
        // keep streaming (event streams too) without holding one here.
        response = await link.fetchStream(browserProxyTransportRequest({ method: event.method, url, headers, body }, controller.signal));
      } finally {
        this.releaseSlot(entry.backendId);
      }
      if (response.status !== 200) {
        const failure = browserProxyFailure(response.status, await collectText(response.body), display);
        await this.reply(requestId, textResponse(502, failure.kind === 'backend-outdated'
          ? t('preview.backendOutdated')
          : failure.kind === 'target-unreachable'
            ? t('preview.targetUnreachable', { target: failure.target })
            : t('preview.forwardFailed', { target: failure.target, reason: failure.reason })));
        return;
      }
      const head = parseBrowserProxyResponseHead(response.headers);
      if (!head) {
        drain(response.body);
        await this.reply(requestId, textResponse(502, t('preview.forwardFailed', { target: display, reason: 'malformed proxy response' })));
        return;
      }
      await native.respondHead(requestId, head.status, this.responseHeaders(entry.backendId, head.headers));
      headSent = true;
      if (!browserProxyHasBody(event.method, head.status)) {
        drain(response.body);
      } else {
        for await (const chunk of response.body) {
          if (controller.signal.aborted) break;
          await native.write(requestId, chunk);
        }
      }
      if (controller.signal.aborted) return;
      await native.end(requestId);
    } catch (error) {
      // The page dropped the request: nothing to answer.
      if (controller.signal.aborted) return;
      if (headSent) {
        await native.abort(requestId).catch(() => undefined);
        return;
      }
      await this.reply(requestId, textResponse(502, t('preview.forwardFailed', { target: display, reason: error instanceof Error ? error.message : String(error) })));
    } finally {
      this.pending.delete(requestId);
    }
  }

  /**
   * The page's headers as the backend should send them: the session cookie
   * stripped, and an `origin` / `referer` naming a moved listener's local
   * port named with the target's again.
   */
  private requestHeaders(backendId: string, headers: readonly BrowserProxyHeader[], cookie: string): BrowserProxyHeader[] {
    const kept = browserProxyRequestHeaders(headers.filter(([name]) => name.toLowerCase() !== 'cookie'));
    const mapped = kept.map(([name, value]): BrowserProxyHeader => {
      if (name !== 'origin' && name !== 'referer') return [name, value];
      const target = this.targetUrl(backendId, value);
      if (!target) return [name, value];
      // `URL` adds a trailing slash an Origin header never has.
      return [name, name === 'origin' ? new URL(target).origin : target];
    });
    return cookie ? [...mapped, ['cookie', cookie]] : mapped;
  }

  /** A redirect to a target port with a moved listener goes to its local port instead. */
  private responseHeaders(backendId: string, headers: readonly BrowserProxyHeader[]): BrowserProxyHeader[] {
    return headers.map(([name, value]): BrowserProxyHeader => {
      if (name.toLowerCase() !== 'location' || !isLoopbackUrl(value)) return [name, value];
      return [name, this.localUrl(backendId, value) ?? value];
    });
  }

  /** Waits for one of the backend's in-flight slots; rejects if the page drops the request first. */
  private async acquireSlot(backendId: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    let slots = this.slots.get(backendId);
    if (!slots) {
      slots = { inFlight: 0, waiting: [] };
      this.slots.set(backendId, slots);
    }
    if (slots.inFlight < BROWSER_PROXY_MAX_IN_FLIGHT) {
      slots.inFlight += 1;
      return;
    }
    const queue = slots.waiting;
    await new Promise<void>((resolve, reject) => {
      const grant = () => {
        signal.removeEventListener('abort', abort);
        resolve();
      };
      const abort = () => {
        const index = queue.indexOf(grant);
        if (index >= 0) queue.splice(index, 1);
        reject(signal.reason);
      };
      queue.push(grant);
      signal.addEventListener('abort', abort, { once: true });
    });
  }

  /** Hands the slot to the next waiting request, or frees it. */
  private releaseSlot(backendId: string): void {
    const slots = this.slots.get(backendId);
    if (!slots) return;
    const next = slots.waiting.shift();
    if (next) next();
    else slots.inFlight -= 1;
  }
}

export const previewServers = new PreviewServers({
  native: PreviewServer,
  link: (backendId) => links.link(backendId),
});
