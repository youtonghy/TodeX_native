import { encodeBase64Url } from '@todex/protocol/transportCrypto';
import type { SecureRequest, SecureStreamResponse } from '@todex/protocol/secureTransport';
import type { AppStateStatus } from 'react-native';
import type { PreviewServerEvents, PreviewServerNative, PreviewServerRequestEvent } from '../../modules/preview-server/src/types';
import type { KeyValueStore } from '../platform/storage';
import { PREVIEW_BOOTSTRAP_PATH, PREVIEW_COOKIE, PreviewServers, loopbackHostFor, splitSessionCookie, type AppStateSource } from './previewServers';

type Sent = { status: number; headers: [string, string][]; chunks: string[]; ended: boolean; aborted: boolean };

class FakeNative implements PreviewServerNative {
  readonly taken = new Set<number>();
  readonly servers = new Map<string, number>();
  readonly sent = new Map<string, Sent>();
  readonly bodies = new Map<string, Uint8Array>();
  private nextFree = 49000;
  private readonly handlers: { [E in keyof PreviewServerEvents]: PreviewServerEvents[E][] } = { onRequest: [], onClose: [] };

  async start(serverId: string, port: number) {
    if (port && this.taken.has(port)) throw Object.assign(new Error('in use'), { code: 'ERR_PORT_IN_USE' });
    const bound = port || (this.nextFree += 1);
    this.taken.add(bound);
    this.servers.set(serverId, bound);
    return { port: bound, ipv6: false };
  }
  async stop(serverId: string) {
    const port = this.servers.get(serverId);
    if (port !== undefined) this.taken.delete(port);
    this.servers.delete(serverId);
  }
  async takeBody(requestId: string) {
    const body = this.bodies.get(requestId) ?? new Uint8Array();
    this.bodies.delete(requestId);
    return body;
  }
  async respondHead(requestId: string, status: number, headers: [string, string][]) {
    this.sent.set(requestId, { status, headers, chunks: [], ended: false, aborted: false });
  }
  async write(requestId: string, chunk: Uint8Array) {
    this.sent.get(requestId)?.chunks.push(new TextDecoder().decode(chunk));
  }
  async end(requestId: string) {
    const sent = this.sent.get(requestId);
    if (sent) sent.ended = true;
  }
  async abort(requestId: string) {
    const sent = this.sent.get(requestId);
    if (sent) sent.aborted = true;
  }
  addListener<E extends keyof PreviewServerEvents>(eventName: E, listener: PreviewServerEvents[E]) {
    const list = this.handlers[eventName] as PreviewServerEvents[E][];
    list.push(listener);
    return { remove: () => { list.splice(list.indexOf(listener), 1); } };
  }
  request(event: PreviewServerRequestEvent) {
    this.handlers.onRequest.forEach((listener) => listener(event));
  }
  close(serverId: string, requestId: string) {
    this.handlers.onClose.forEach((listener) => listener({ serverId, requestId }));
  }
}

class FakeAppState implements AppStateSource {
  currentState: AppStateStatus = 'active';
  private listener: ((state: AppStateStatus) => void) | null = null;
  addEventListener(_type: 'change', listener: (state: AppStateStatus) => void) {
    this.listener = listener;
    return { remove: () => { this.listener = null; } };
  }
  change(state: AppStateStatus) {
    this.currentState = state;
    this.listener?.(state);
  }
}

const memoryKv = (): KeyValueStore => {
  const data = new Map<string, unknown>();
  return {
    getJson: async (key) => data.get(key) ?? null,
    setJson: async (key, value) => { data.set(key, value); },
    remove: async (key) => { data.delete(key); },
  };
};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const proxyAnswer = (status: number, headers: [string, string][], chunks: string[]): SecureStreamResponse => ({
  status: 200,
  headers: {
    'x-todex-proxy-status': String(status),
    'x-todex-proxy-headers': encodeBase64Url(new TextEncoder().encode(JSON.stringify(headers))),
  },
  body: (async function* () {
    for (const chunk of chunks) yield new TextEncoder().encode(chunk);
  })(),
});

function setup(fetchStream?: (request: SecureRequest) => Promise<SecureStreamResponse>) {
  const native = new FakeNative();
  const appState = new FakeAppState();
  const requests: SecureRequest[] = [];
  let tokens = 0;
  const servers = new PreviewServers({
    native,
    link: () => ({
      fetchStream: (request) => {
        requests.push(request);
        return fetchStream ? fetchStream(request) : Promise.resolve(proxyAnswer(200, [['content-type', 'text/html']], ['<h1>', 'hi</h1>']));
      },
    }),
    kv: memoryKv(),
    randomToken: () => `token${(tokens += 1)}`,
  });
  servers.attach(appState);
  let sequence = 0;
  const send = async (init: Partial<PreviewServerRequestEvent> & { serverId: string }) => {
    const requestId = `r${(sequence += 1)}`;
    native.request({ requestId, method: 'GET', target: '/', headers: [], bodyLength: 0, ...init });
    await settle();
    return requestId;
  };
  const serverOf = (port: number) => [...native.servers].find(([, bound]) => bound === port)?.[0] ?? '';
  return { native, appState, requests, servers, send, serverOf };
}

const bodyOf = (request: SecureRequest) => JSON.parse(typeof request.body === 'string' ? request.body : '{}') as { method: string; url: string; headers: [string, string][]; body?: string };

test('cookie and host helpers', () => {
  expect(splitSessionCookie(`a=1; ${PREVIEW_COOKIE}=t; b=2`, 't')).toEqual({ authorized: true, rest: 'a=1; b=2' });
  expect(splitSessionCookie(`${PREVIEW_COOKIE}=x`, 't')).toEqual({ authorized: false, rest: '' });
  expect(splitSessionCookie(undefined, 't')).toEqual({ authorized: false, rest: '' });
  expect(loopbackHostFor('localhost:5173', 5173)).toBe('localhost');
  expect(loopbackHostFor('[::1]:5173', 5173)).toBe('[::1]');
  expect(loopbackHostFor('127.0.0.1:5174', 5173)).toBeNull();
  expect(loopbackHostFor('evil.example:5173', 5173)).toBeNull();
  expect(loopbackHostFor('localhost', 5173)).toBeNull();
});

test('a listener takes the target port and maps URLs both ways', async () => {
  const { native, servers } = setup();
  servers.retain('tab', 'b1', [{ port: 5173, scheme: 'http' }]);
  await settle();
  expect(servers.listener('b1', 5173)).toMatchObject({ phase: 'running', localPort: 5173, moved: false, generation: 1 });
  expect(servers.localUrl('b1', 'http://localhost:5173/a?b=1')).toBe('http://localhost:5173/a?b=1');
  expect(servers.localUrl('b2', 'http://localhost:5173/')).toBeNull();
  expect(servers.targetUrl('b1', 'http://127.0.0.1:5173/x')).toBe('http://127.0.0.1:5173/x');
  expect(servers.isLocalPage('b1', 'https://example.com/')).toBe(false);
  const bootstrap = servers.bootstrapUrl('b1', 'http://localhost:5173/a');
  expect(bootstrap).toMatch(new RegExp(`^http://localhost:5173${PREVIEW_BOOTSTRAP_PATH}\\?token=token1&next=http%3A%2F%2F127\\.0\\.0\\.1%3A5173`));
  servers.release('tab');
  await settle();
  expect(servers.listener('b1', 5173)).toBeUndefined();
  expect(native.servers.size).toBe(0);
});

test('a taken port moves the listener and rewrites redirects and origins', async () => {
  const { native, servers, send, requests } = setup(async () => proxyAnswer(302, [['Location', 'http://localhost:5173/login'], ['Set-Cookie', 'sid=1']], []));
  native.taken.add(5173);
  servers.retain('tab', 'b1', [{ port: 5173, scheme: 'http' }]);
  await settle();
  const listener = servers.listener('b1', 5173);
  expect(listener).toMatchObject({ phase: 'running', moved: true });
  const local = listener?.localPort ?? 0;
  expect(servers.localUrl('b1', 'http://localhost:5173/a')).toBe(`http://localhost:${local}/a`);
  expect(servers.targetUrl('b1', `http://localhost:${local}/a`)).toBe('http://localhost:5173/a');
  const serverId = [...native.servers].find(([, port]) => port === local)?.[0] ?? '';
  const id = await send({
    serverId,
    method: 'POST',
    target: '/api',
    headers: [['Host', `localhost:${local}`], ['Cookie', `${PREVIEW_COOKIE}=token1; theme=dark`], ['Origin', `http://localhost:${local}`]],
  });
  expect(bodyOf(requests[0])).toMatchObject({
    method: 'POST',
    url: 'http://localhost:5173/api',
    headers: [['origin', 'http://localhost:5173'], ['cookie', 'theme=dark']],
  });
  expect(native.sent.get(id)).toMatchObject({ status: 302, ended: true });
  expect(native.sent.get(id)?.headers).toEqual([['Location', `http://localhost:${local}/login`], ['Set-Cookie', 'sid=1']]);
});

test('requests need the session cookie and a loopback Host naming the listener port', async () => {
  const { native, servers, send, serverOf, requests } = setup();
  servers.retain('tab', 'b1', [{ port: 5173, scheme: 'http' }]);
  await settle();
  const serverId = serverOf(5173);
  const noCookie = await send({ serverId, headers: [['host', 'localhost:5173']] });
  expect(native.sent.get(noCookie)?.status).toBe(403);
  const rebinding = await send({ serverId, headers: [['host', 'attacker.example:5173'], ['cookie', `${PREVIEW_COOKIE}=token1`]] });
  expect(native.sent.get(rebinding)?.status).toBe(403);
  const wrongPort = await send({ serverId, headers: [['host', 'localhost:80'], ['cookie', `${PREVIEW_COOKIE}=token1`]] });
  expect(native.sent.get(wrongPort)?.status).toBe(403);
  const badToken = await send({ serverId, target: `${PREVIEW_BOOTSTRAP_PATH}?token=nope&next=${encodeURIComponent('http://localhost:5173/')}`, headers: [['host', 'localhost:5173']] });
  expect(native.sent.get(badToken)?.status).toBe(403);
  const offsite = await send({ serverId, target: `${PREVIEW_BOOTSTRAP_PATH}?token=token1&next=${encodeURIComponent('https://example.com/')}`, headers: [['host', 'localhost:5173']] });
  expect(native.sent.get(offsite)?.status).toBe(403);
  expect(requests).toHaveLength(0);

  const bootstrap = await send({ serverId, target: `${PREVIEW_BOOTSTRAP_PATH}?token=token1&next=${encodeURIComponent('http://localhost:5173/app')}`, headers: [['host', 'localhost:5173']] });
  const sent = native.sent.get(bootstrap);
  expect(sent?.status).toBe(302);
  expect(sent?.headers).toContainEqual(['set-cookie', `${PREVIEW_COOKIE}=token1; Path=/; HttpOnly; SameSite=Lax`]);
  expect(sent?.headers).toContainEqual(['location', 'http://localhost:5173/app']);

  const page = await send({ serverId, target: '/app', headers: [['host', 'localhost:5173'], ['cookie', `${PREVIEW_COOKIE}=token1`], ['x-todex-device', 'x']] });
  expect(bodyOf(requests[0])).toEqual({ method: 'GET', url: 'http://localhost:5173/app', headers: [] });
  expect(native.sent.get(page)).toMatchObject({ status: 200, chunks: ['<h1>', 'hi</h1>'], ended: true });
});

test('request bodies are forwarded as base64 and failures become error pages', async () => {
  let answer: SecureStreamResponse = { status: 502, headers: {}, body: (async function* () { yield new TextEncoder().encode(JSON.stringify({ code: 'BROWSER_TARGET_UNREACHABLE', message: 'refused' })); })() };
  const { native, servers, send, serverOf, requests } = setup(async () => answer);
  servers.retain('tab', 'b1', [{ port: 3000, scheme: 'http' }]);
  await settle();
  const serverId = serverOf(3000);
  const auth: [string, string][] = [['host', '127.0.0.1:3000'], ['cookie', `${PREVIEW_COOKIE}=token1`]];
  native.bodies.set('r1', new TextEncoder().encode('{"a":1}'));
  const unreachable = await send({ serverId, method: 'PUT', target: '/x', headers: auth, bodyLength: 7 });
  expect(bodyOf(requests[0]).body).toBe('eyJhIjoxfQ==');
  expect(native.sent.get(unreachable)?.status).toBe(502);
  expect(native.sent.get(unreachable)?.chunks.join('')).toContain('127.0.0.1:3000');
  answer = { status: 404, headers: {}, body: (async function* () {})() };
  const outdated = await send({ serverId, headers: auth });
  expect(native.sent.get(outdated)?.chunks.join('')).toBe('This backend does not support page forwarding. Update the backend and try again.');
});

test('at most six forwarded requests per backend wait for their head, and a closed connection aborts its request', async () => {
  const waiting: { request: SecureRequest; resolve: (response: SecureStreamResponse) => void }[] = [];
  const { native, servers, send, serverOf, requests } = setup((request) => new Promise((resolve, reject) => {
    waiting.push({ request, resolve });
    request.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  servers.retain('tab', 'b1', [{ port: 5173, scheme: 'http' }]);
  await settle();
  const serverId = serverOf(5173);
  const auth: [string, string][] = [['host', 'localhost:5173'], ['cookie', `${PREVIEW_COOKIE}=token1`]];
  const ids: string[] = [];
  for (let index = 0; index < 8; index += 1) ids.push(await send({ serverId, target: `/m${index}`, headers: auth }));
  expect(requests).toHaveLength(6);
  // A queued request the page drops never reaches the backend.
  native.close(serverId, ids[6]);
  await settle();
  waiting[0].resolve(proxyAnswer(200, [], ['ok']));
  await settle();
  expect(requests).toHaveLength(7);
  expect(bodyOf(requests[6]).url).toBe('http://localhost:5173/m7');
  expect(native.sent.get(ids[0])).toMatchObject({ status: 200, ended: true });
  // A forwarded request the page drops is aborted on the link.
  native.close(serverId, ids[1]);
  await settle();
  expect(waiting[1].request.signal?.aborted).toBe(true);
  expect(native.sent.has(ids[1])).toBe(false);
});

test('listeners stop in the background and come back with a new token', async () => {
  const { native, servers, appState } = setup();
  servers.retain('tab', 'b1', [{ port: 5173, scheme: 'http' }, { port: 8080, scheme: 'http' }]);
  await settle();
  expect(native.servers.size).toBe(2);
  appState.change('inactive');
  await settle();
  expect(native.servers.size).toBe(2);
  appState.change('background');
  await settle();
  expect(native.servers.size).toBe(0);
  expect(servers.bootstrapUrl('b1', 'http://localhost:5173/')).toBeNull();
  appState.change('active');
  await settle();
  expect(servers.listener('b1', 5173)).toMatchObject({ phase: 'running', generation: 1 });
  expect(servers.bootstrapUrl('b1', 'http://localhost:5173/')).toContain('token=token2');
});

test('extra ports are kept per backend', async () => {
  const kv = memoryKv();
  await kv.setJson('preview.extraPorts.v1', { b1: [8080, 0, 'x', 8080], b2: 'bad' });
  const servers = new PreviewServers({ native: null, link: () => undefined, kv });
  await servers.hydrateExtraPorts();
  expect(servers.extraPorts.get()).toEqual({ b1: [8080] });
  servers.setExtraPorts('b1', [8080, 9000, 70000]);
  expect(servers.extraPorts.get()).toEqual({ b1: [8080, 9000] });
  servers.setExtraPorts('b1', []);
  expect(servers.extraPorts.get()).toEqual({});
  expect(servers.available).toBe(false);
});

test('one backend owns the persistent web store at a time', async () => {
  const ios = new PreviewServers({ native: null, link: () => undefined, kv: memoryKv(), platform: 'ios' });
  expect(await ios.webStorage('b1')).toBe('shared');
  expect(await ios.webStorage('b2')).toBe('fresh');
  expect(await ios.webStorage('b2')).toBe('fresh');
  expect(await ios.webStorage('b1')).toBe('shared');
  const android = new PreviewServers({ native: null, link: () => undefined, kv: memoryKv(), platform: 'android' });
  expect(await android.webStorage('b1')).toBe('shared');
  expect(await android.webStorage('b2')).toBe('fresh');
  expect(await android.webStorage('b2')).toBe('shared');
  expect(await android.webStorage('b1')).toBe('fresh');
});

test('the first retain attaches to the native server by itself', async () => {
  const native = new FakeNative();
  const servers = new PreviewServers({ native, link: () => undefined, kv: memoryKv(), randomToken: () => 't' });
  servers.retain('tab', 'b1', [{ port: 5173, scheme: 'http' }]);
  await settle();
  native.request({ serverId: [...native.servers.keys()][0], requestId: 'r1', method: 'GET', target: '/', headers: [['host', 'localhost:5173']], bodyLength: 0 });
  await settle();
  expect(native.sent.get('r1')?.status).toBe(403);
});
