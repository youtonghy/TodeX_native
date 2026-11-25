import type { BackendProbeResult } from '@todex/protocol/connectionProbe';
import { generateDeviceIdentity } from '@todex/protocol/deviceAuth';
import { EncryptionRequiredError, type SecureSocket, type SecureSocketOptions, type SecureTransport } from '@todex/protocol/secureTransport';
import type { SocketVerification } from '@todex/protocol/socketVerification';
import type { BackendProfile } from './backends';
import { ProtocolCommandError } from './commands';
import { BackendLink, LINK_SILENCE_LIMIT_MS, type LinkDeps } from './link';

const device = generateDeviceIdentity();
const profile: BackendProfile = {
  id: 'backend-1', name: 'Lab', serverUrl: 'http://192.168.1.20:7345', tenantId: 'local',
  deviceSecret: device.secretKey, encryptionProtocol: 'ml-kem-768', encryptionPublicKey: 'pub', transportVerified: true,
  createdAt: 0, updatedAt: 0,
};

/** A socket the test drives: `open()`, `receive()`, `drop(code)`. */
class FakeSocket implements SecureSocket {
  readonly encrypted = true;
  ready = false;
  closed = false;
  sent: string[] = [];
  constructor(private readonly handlers: SecureSocketOptions) {}
  send(text: string) { this.sent.push(text); }
  close() { this.closed = true; this.ready = false; }
  open() { this.ready = true; this.handlers.onOpen?.(); }
  receive(frame: object) { this.handlers.onMessage?.(JSON.stringify(frame)); }
  drop(code = 1006) { this.ready = false; this.closed = true; this.handlers.onClose?.({ code, reason: '' }); }
}

function setup(options: { policy?: () => Promise<void>; now?: () => number } = {}) {
  const sockets: FakeSocket[] = [];
  let timers: { callback: () => void; ms: number; id: number }[] = [];
  let nextTimer = 0;
  let pass: () => void = () => undefined;
  const transport: SecureTransport = {
    mode: 'v2',
    fetch: async () => ({ status: 200, headers: {}, body: new Uint8Array() }),
    fetchStream: async () => { throw new Error('unused'); },
    openSocket: (handlers = {}) => {
      const socket = new FakeSocket(handlers);
      sockets.push(socket);
      return socket;
    },
  };
  const probe = async (): Promise<BackendProbeResult> => ({
    ok: true, origin: profile.serverUrl, error: null, code: '', providers: [],
    version: { name: 'todex-agentd', version: '1.0.0', deployment: 'host', pathMappings: [] },
  });
  const deps: LinkDeps = {
    verifyPolicy: options.policy ?? (async () => undefined),
    createTransport: () => transport,
    probe,
    startVerification: (): SocketVerification => {
      let resolve!: () => void;
      const done = new Promise<void>((settle) => { resolve = settle; });
      pass = resolve;
      return { done, settled: false, handleMessage: () => undefined, fail: () => undefined };
    },
    random: () => 0.5,
    now: options.now ?? (() => 0),
    setTimeout: (callback, ms) => { nextTimer += 1; timers.push({ callback, ms, id: nextTimer }); return nextTimer; },
    clearTimeout: (handle) => { timers = timers.filter((timer) => timer.id !== handle); },
  };
  const events = { opened: 0, closed: 0, messages: [] as string[] };
  const link = new BackendLink(profile, deps, {
    onOpen: () => { events.opened += 1; },
    onClose: () => { events.closed += 1; },
    onMessage: (_link, message) => { events.messages.push(message.type); },
  });
  const tick = async () => { for (let index = 0; index < 10; index += 1) await Promise.resolve(); };
  /** Runs (and removes) the pending timer scheduled for `ms`. */
  const fire = (ms: number) => {
    const timer = timers.find((entry) => entry.ms === ms);
    if (!timer) throw new Error(`no ${ms} ms timer`);
    timers = timers.filter((entry) => entry !== timer);
    timer.callback();
  };
  return { link, sockets, get timers() { return timers; }, events, tick, fire, verify: () => pass() };
}

test('opens only after the verification pong, then flushes queued commands and routes answers', async () => {
  const { link, sockets, events, tick, verify } = setup();
  const answer = link.request('history.encryption.get', {});
  link.start();
  await tick();
  sockets[0].open();
  expect(link.status.get().phase).toBe('connecting');
  expect(sockets[0].sent).toEqual([]);
  verify();
  await tick();
  expect(link.status.get()).toMatchObject({ phase: 'open', epoch: 1, version: { version: '1.0.0' } });
  expect(events.opened).toBe(1);
  const command = JSON.parse(sockets[0].sent[0]) as { id: string; type: string };
  expect(command.type).toBe('history.encryption.get');
  sockets[0].receive({ id: command.id, type: 'server.result', payload: { mode: 'e2e' } });
  await expect(answer).resolves.toEqual({ mode: 'e2e' });
  sockets[0].receive({ type: 'conversation.event', payload: {} });
  expect(events.messages).toEqual(['conversation.event']);
});

test('a drop reconnects with back-off; a sent command without an answer is never resent', async () => {
  const harness = setup();
  const { link, sockets, tick, verify } = harness;
  link.start();
  await tick();
  sockets[0].open();
  verify();
  await tick();
  const pending = link.request('conversation.prompt', { text: 'hi' });
  expect(sockets[0].sent).toHaveLength(1);
  sockets[0].drop();
  await expect(pending).rejects.toMatchObject({ state: 'unknown' });
  expect(link.status.get().phase).toBe('closed');
  expect(harness.timers).toHaveLength(1);
  harness.timers[0].callback();
  await tick();
  sockets[1].open();
  verify();
  await tick();
  expect(link.status.get()).toMatchObject({ phase: 'open', epoch: 2 });
  expect(sockets[1].sent).toEqual([]);
});

test('a revoked device (4401) stops and asks for pairing', async () => {
  const harness = setup();
  const { link, sockets, tick, verify } = harness;
  link.start();
  await tick();
  sockets[0].open();
  verify();
  await tick();
  sockets[0].drop(4401);
  expect(link.status.get()).toMatchObject({ phase: 'error', needsRepair: true });
  expect(harness.timers).toHaveLength(0);
});

test('two unanswered heartbeats drop a half-open socket and reconnect', async () => {
  // Command timeouts run on the global timer.
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  const harness = setup();
  const { link, sockets, tick, verify, fire } = harness;
  link.start();
  await tick();
  sockets[0].open();
  verify();
  await tick();
  for (let beat = 0; beat < 2; beat += 1) {
    fire(30_000);
    await tick();
    expect(JSON.parse(sockets[0].sent[beat]).type).toBe('server.ping');
    jest.advanceTimersByTime(10_000);
    await tick();
  }
  expect(sockets[0].closed).toBe(true);
  expect(link.status.get().phase).toBe('closed');
  expect(harness.timers.some((timer) => timer.ms === 1500)).toBe(true);
  jest.useRealTimers();
});

test('back in the foreground, a link silent past the backend\'s timeout reconnects without waiting for a ping', async () => {
  // Command timeouts run on the global timer.
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  let now = 0;
  const { link, sockets, tick, verify } = setup({ now: () => now });
  link.start();
  await tick();
  sockets[0].open();
  verify();
  await tick();
  // Heard recently: it is pinged and stays.
  now = LINK_SILENCE_LIMIT_MS;
  void link.checkAlive();
  expect(JSON.parse(sockets[0].sent.at(-1) ?? '{}').type).toBe('server.ping');
  expect(sockets[0].closed).toBe(false);
  // A frame resets the silence.
  sockets[0].receive({ type: 'conversation.event', payload: {} });
  now += LINK_SILENCE_LIMIT_MS + 1;
  await link.checkAlive();
  expect(sockets[0].closed).toBe(true);
  expect(link.status.get().phase).toBe('connecting');
  await tick();
  expect(sockets).toHaveLength(2);
  jest.useRealTimers();
});

test('a policy refusal that needs pairing does not retry; server errors reject their command', async () => {
  const refused = setup({ policy: async () => { throw new EncryptionRequiredError(profile.serverUrl); } });
  refused.link.start();
  await refused.tick();
  expect(refused.link.status.get()).toMatchObject({ phase: 'error', needsRepair: true, code: 'encryption_required' });
  expect(refused.timers).toHaveLength(0);

  const { link, sockets, tick, verify } = setup();
  link.start();
  await tick();
  sockets[0].open();
  verify();
  await tick();
  const failing = link.request('conversation.rename', {});
  const { id } = JSON.parse(sockets[0].sent[0]) as { id: string };
  sockets[0].receive({ id, type: 'server.error', payload: { code: 'CONFLICT', message: 'busy' } });
  await expect(failing).rejects.toEqual(expect.objectContaining({ state: 'rejected', code: 'CONFLICT' }));
  await failing.catch((error: unknown) => expect(error).toBeInstanceOf(ProtocolCommandError));
});

test('stop closes the socket, tells listeners, and cancels reconnects', async () => {
  const harness = setup();
  const { link, sockets, tick, events } = harness;
  link.start();
  await tick();
  link.stop();
  expect(sockets[0].closed).toBe(true);
  expect(events.closed).toBe(1);
  expect(link.status.get().phase).toBe('idle');
  sockets[0].drop();
  expect(harness.timers).toHaveLength(0);
});
