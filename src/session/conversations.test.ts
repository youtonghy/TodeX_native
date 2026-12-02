import type { AppStateStatus } from 'react-native';
import type { SecureRequest, SecureTransport } from '@todex/protocol/secureTransport';
import { V2ApiClient, type ConversationManifest } from '@todex/protocol/v2';
import type { KeyValueStore } from '../platform/storage';
import { ConversationList, NONE_WORKSPACE_ID, conversationBadge, workspaceConversations } from './conversations';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import type { AppStateSource } from './links';
import { createStore } from './store';

const manifest = (id: string, extra: Partial<ConversationManifest> = {}): ConversationManifest => ({
  schemaVersion: 3, id, provider: 'codex', ownerId: 'o', workspace: '/w/app', workspaceId: 'ws_app', title: id,
  status: 'idle', lastSequence: 4, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...extra,
});

function setup(initial: ConversationManifest[], options: ConstructorParameters<typeof ConversationList>[4] = {}) {
  let conversations = initial;
  const json = (value: unknown) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(value)) });
  const transport: SecureTransport = {
    mode: 'v2',
    fetch: async (request: SecureRequest) => {
      if (request.path === '/v2/workspaces') return json({ workspaces: [{ id: 'ws_app', name: 'App', path: '/w/app', sessionId: '', tenantId: 'local', model: '', approvalPolicy: '', sandboxMode: '', createdAt: 1, updatedAt: 1 }] });
      if (request.path === '/v2/conversations') return json({ conversations });
      return { status: 404, headers: {}, body: new Uint8Array() };
    },
    fetchStream: async () => { throw new Error('unused'); },
    openSocket: () => { throw new Error('unused'); },
  };
  const status = createStore<LinkStatus>({ ...INITIAL_LINK_STATUS, phase: 'open' });
  const link: LinkHandle = {
    id: 'b1', status, request: jest.fn(async (_type: string, payload: Record<string, unknown>) => ({ conversationId: payload.conversationId, readSequence: payload.sequence })),
    api: () => new V2ApiClient({ serverUrl: 'http://h', transport, historyEncryption: true }),
    fetch: (request) => transport.fetch(request),
  };
  let events: LinkEvents = {};
  const decryptor = { decryptTitle: jest.fn(async (id: string) => (id === 'locked' ? null : `secret ${id}`)) };
  const kv: KeyValueStore = { getJson: async () => null, setJson: jest.fn(async () => undefined), remove: async () => undefined };
  // Frames run only when the test says so.
  const frames: (() => void)[] = [];
  const schedule = (task: () => void) => {
    frames.push(task);
    return () => { frames.splice(frames.indexOf(task), 1); };
  };
  let onAppState: (state: AppStateStatus) => void = () => undefined;
  const appState: AppStateSource = { currentState: 'active', addEventListener: (_type, listener) => { onAppState = listener; return { remove: () => undefined }; } };
  const list = new ConversationList(
    { link: () => link, listen: (listener) => { events = listener; return () => undefined; } },
    { decryptor: async () => decryptor, onUnlocked: () => () => undefined },
    kv,
    schedule,
    { yieldTurn: async () => undefined, ...options },
  );
  const stop = list.attach(appState);
  let notifications = 0;
  list.byBackend.subscribe(() => { notifications += 1; });
  return {
    list, decryptor, kv, stop, status, link,
    setConversations: (next: ConversationManifest[]) => { conversations = next; },
    readEvent: (payload: unknown) => events.onMessage?.(link, { type: 'conversation.read', payload: payload as Record<string, unknown> }, {}),
    frame: () => { for (const task of frames.splice(0)) task(); },
    notifications: () => notifications,
    appState: (state: AppStateStatus) => onAppState(state),
    event: (payload: unknown) => events.onMessage?.(link, { type: 'conversation.event', payload: payload as Record<string, unknown> }, {}),
  };
}

const liveEvent = (conversationId: string, sequence: number, type: string) =>
  ({ conversationId, sequence, type, time: '2026-10-04T00:00:00Z', eventId: `e${sequence}`, schemaVersion: 1, payload: {} });

test('groups conversations by workspace, hides archived and child ones, decrypts titles', async () => {
  const { list } = setup([
    manifest('a', { updatedAt: '2026-10-02T00:00:00Z' }),
    manifest('b'),
    manifest('scratch', { scratchWorkspace: true, workspaceId: undefined }),
    manifest('gone', { workspaceId: 'ws_deleted' }),
    manifest('old', { archivedAt: '2026-10-03T00:00:00Z' }),
    manifest('child', { parentConversationId: 'a' }),
    manifest('enc', { title: undefined, titleEnc: { kid: 'k', ct: 'c' } }),
    manifest('locked', { title: undefined, titleEnc: { kid: 'k', ct: 'c' } }),
  ]);
  await list.refresh('b1');
  const data = list.data('b1');
  expect(data.workspaces.map((workspace) => workspace.id)).toEqual([NONE_WORKSPACE_ID, 'ws_app']);
  expect(workspaceConversations(data, 'ws_app', new Set()).map((item) => item.id)).toEqual(['a', 'b', 'enc', 'locked']);
  expect(workspaceConversations(data, NONE_WORKSPACE_ID, new Set()).map((item) => item.id).sort()).toEqual(['gone', 'scratch']);
  expect(list.find('b1', 'enc')?.title).toBe('secret enc');
  expect(list.find('b1', 'locked')?.title).toBeNull();
  expect(list.find('b1', 'a')?.title).toBe('a');
});

test('pins come first; live events move the status; read positions drive the unread dot', async () => {
  const { list, event } = setup([manifest('a', { updatedAt: '2026-10-02T00:00:00Z' }), manifest('b'), manifest('p', { ephemeral: true })]);
  await list.refresh('b1');
  list.togglePin('b1', 'b');
  list.togglePin('b1', 'p');
  const pins = new Set(list.pins.get());
  expect(pins.has('b1:p')).toBe(false);
  expect(workspaceConversations(list.data('b1'), 'ws_app', pins).map((item) => item.id)).toEqual(['b', 'a', 'p']);

  event({ conversationId: 'a', sequence: 5, type: 'turn.started', time: '2026-10-04T00:00:00Z', eventId: 'e', schemaVersion: 1, payload: {} });
  list.flush();
  const a = list.find('b1', 'a');
  expect(a?.status).toBe('running');
  expect(a?.lastSequence).toBe(5);
  expect(a && conversationBadge(a, list.seen.get())).toBe('working');

  list.markSeen('b1', 'b', 4);
  event({ conversationId: 'b', sequence: 6, type: 'turn.completed', time: '2026-10-04T00:01:00Z', eventId: 'e2', schemaVersion: 1, payload: {} });
  list.flush();
  const b = list.find('b1', 'b');
  expect(b && conversationBadge(b, list.seen.get())).toBe('unread');
  list.markSeen('b1', 'p', 9);
  list.flush();
  expect(list.seen.get()['b1:p']).toBeUndefined();
});

test('a burst of live events changes the list once per frame, in arrival order', async () => {
  const { list, event, frame, notifications } = setup([manifest('a'), manifest('b'), manifest('c')]);
  await list.refresh('b1');
  const before = list.data('b1');
  const count = notifications();
  event(liveEvent('a', 5, 'turn.started'));
  for (let sequence = 6; sequence < 106; sequence += 1) event(liveEvent('a', sequence, 'message.delta'));
  event(liveEvent('b', 5, 'turn.started'));
  event(liveEvent('b', 6, 'permission.requested'));
  event(liveEvent('c', 5, 'turn.started'));
  event(liveEvent('c', 6, 'turn.failed'));
  event(liveEvent('missing', 5, 'turn.started'));
  expect(notifications()).toBe(count);
  frame();
  expect(notifications()).toBe(count + 1);
  expect(list.find('b1', 'a')).toMatchObject({ status: 'running', lastSequence: 105 });
  expect(list.find('b1', 'b')?.status).toBe('waiting_permission');
  expect(list.find('b1', 'c')?.status).toBe('failed');
  expect(list.data('b1').workspaces).toBe(before.workspaces);

  // An event that changes nothing (already applied) leaves the list alone.
  event(liveEvent('a', 50, 'message.delta'));
  frame();
  expect(notifications()).toBe(count + 1);
});

test('a refresh keeps unchanged entries and the list itself when nothing changed', async () => {
  const conversations = [manifest('a'), manifest('b'), manifest('enc', { title: undefined, titleEnc: { kid: 'k', ct: 'one' } })];
  const { list, notifications } = setup(conversations);
  await list.refresh('b1');
  const first = list.data('b1');
  const count = notifications();

  await list.refresh('b1');
  expect(notifications()).toBe(count);
  expect(list.data('b1')).toBe(first);

  conversations[0] = manifest('a', { archivedAt: '2026-10-05T00:00:00Z' });
  conversations[2] = manifest('enc', { title: undefined, titleEnc: { kid: 'k', ct: 'two' } });
  await list.refresh('b1');
  const next = list.data('b1');
  expect(next.conversations).not.toBe(first.conversations);
  expect(next.workspaces).toBe(first.workspaces);
  expect(list.find('b1', 'a')?.manifest.archivedAt).toBe('2026-10-05T00:00:00Z');
  expect(list.find('b1', 'b')).toBe(first.conversations[1]);
  expect(list.find('b1', 'enc')?.title).toBe('secret enc');
  expect(list.find('b1', 'enc')?.manifest.titleEnc?.ct).toBe('two');
});

test('decrypted titles arrive together instead of one list update each', async () => {
  const many = Array.from({ length: 40 }, (_, index) => manifest(`t${index}`, { title: undefined, titleEnc: { kid: 'k', ct: `c${index}` } }));
  const { list, notifications } = setup(many);
  await list.refresh('b1');
  expect(list.find('b1', 't39')?.title).toBe('secret t39');
  // Progress on, the list, the titles: never one update per title.
  expect(notifications()).toBeLessThanOrEqual(3);
});

test('read positions are written at most once a second, and at once when the app leaves the foreground', async () => {
  jest.useFakeTimers();
  try {
    const { list, kv, frame, appState, stop } = setup([manifest('a', { lastSequence: 300 }), manifest('b', { lastSequence: 300 })]);
    await list.refresh('b1');
    // Read positions move no status: they wait for the slower update.
    for (let sequence = 1; sequence <= 100; sequence += 1) {
      list.markSeen('b1', 'a', sequence);
      frame();
    }
    expect(list.seen.get()['b1:a']).toBeUndefined();
    jest.advanceTimersByTime(400);
    expect(list.seen.get()['b1:a']).toBe(100);
    expect(kv.setJson).not.toHaveBeenCalled();
    jest.advanceTimersByTime(600);
    expect(kv.setJson).not.toHaveBeenCalled();
    jest.advanceTimersByTime(400);
    expect(kv.setJson).toHaveBeenCalledTimes(1);
    expect(kv.setJson).toHaveBeenLastCalledWith('conversations.seen.v1', { 'b1:a': 100 });

    // Not yet applied, not yet written: leaving the foreground does both.
    list.markSeen('b1', 'b', 7);
    appState('background');
    expect(kv.setJson).toHaveBeenCalledTimes(2);
    expect(kv.setJson).toHaveBeenLastCalledWith('conversations.seen.v1', { 'b1:a': 100, 'b1:b': 7 });

    list.markSeen('b1', 'a', 120);
    stop();
    expect(kv.setJson).toHaveBeenLastCalledWith('conversations.seen.v1', { 'b1:a': 120, 'b1:b': 7 });
  } finally {
    jest.useRealTimers();
  }
});

test('a title renamed elsewhere (new ciphertext) is decrypted again', async () => {
  const conversations = [manifest('enc', { title: undefined, titleEnc: { kid: 'k', ct: 'one' } })];
  const { list, decryptor } = setup(conversations);
  await list.refresh('b1');
  expect(decryptor.decryptTitle).toHaveBeenCalledTimes(1);
  await list.refresh('b1');
  expect(decryptor.decryptTitle).toHaveBeenCalledTimes(1);
  conversations[0] = manifest('enc', { title: undefined, titleEnc: { kid: 'k2', ct: 'two' } });
  await list.refresh('b1');
  expect(decryptor.decryptTitle).toHaveBeenCalledTimes(2);
});

test('a delta that moves no status waits for the slower update; a status change goes with the next frame', async () => {
  jest.useFakeTimers();
  try {
    const { list, event, frame, notifications } = setup([manifest('a')]);
    await list.refresh('b1');
    const count = notifications();
    event(liveEvent('a', 5, 'message.delta'));
    frame();
    expect(notifications()).toBe(count);
    jest.advanceTimersByTime(400);
    expect(list.find('b1', 'a')?.lastSequence).toBe(5);
    expect(notifications()).toBe(count + 1);

    event(liveEvent('a', 6, 'turn.started'));
    event(liveEvent('a', 7, 'message.delta'));
    frame();
    expect(list.find('b1', 'a')).toMatchObject({ status: 'running', lastSequence: 7 });
    expect(notifications()).toBe(count + 2);
  } finally {
    jest.useRealTimers();
  }
});

test('lazy titles: only titles something shows are decrypted', async () => {
  const many = Array.from({ length: 10 }, (_, index) => manifest(`t${index}`, { title: undefined, titleEnc: { kid: 'k', ct: `c${index}` } }));
  const { list, decryptor } = setup(many, { lazyTitles: true });
  await list.refresh('b1');
  expect(decryptor.decryptTitle).not.toHaveBeenCalled();
  expect(list.find('b1', 't1')?.title).toBeNull();

  list.wantTitles('b1', ['t1']);
  list.wantTitles('b1', ['t2', 't1']);
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
  expect(decryptor.decryptTitle.mock.calls.map(([id]) => id).sort()).toEqual(['t1', 't2']);
  expect(list.find('b1', 't1')?.title).toBe('secret t1');
  expect(list.find('b1', 't3')?.title).toBeNull();

  list.wantTitles('b1');
  for (let index = 0; index < 50; index += 1) await Promise.resolve();
  expect(decryptor.decryptTitle).toHaveBeenCalledTimes(10);
});

test('a title this device has no key for is not tried again on every refresh', async () => {
  const { list, decryptor } = setup([manifest('locked', { title: undefined, titleEnc: { kid: 'k', ct: 'c' } })]);
  await list.refresh('b1');
  await list.refresh('b1');
  await list.refresh('b1');
  expect(decryptor.decryptTitle).toHaveBeenCalledTimes(1);
  expect(list.find('b1', 'locked')?.title).toBeNull();
});

test('the cached list shows until the backend answers; what is written back has no private conversations or plaintext titles', async () => {
  const written: unknown[] = [];
  const cached = { v: 1, workspaces: [], conversations: [manifest('old', { title: undefined, titleEnc: { kid: 'k', ct: 'c' } })] };
  const cache = {
    readList: async () => cached,
    writeList: async (_backendId: string, value: unknown) => { written.push(value); },
    retainConversations: jest.fn(async () => undefined),
    forgetConversation: jest.fn(async () => undefined),
    exclude: jest.fn(),
  };
  const { list } = setup([manifest('a'), manifest('secret', { ephemeral: true })], { cache });
  await list.restore(['b1']);
  expect(list.data('b1')).toMatchObject({ fromCache: true, loadedAt: 0 });
  expect(list.find('b1', 'old')).toBeDefined();

  await list.refresh('b1');
  expect(list.data('b1').fromCache).toBeUndefined();
  expect(list.find('b1', 'old')).toBeUndefined();
  const saved = JSON.stringify(written[written.length - 1]);
  expect(saved).toContain('"id":"a"');
  expect(saved).not.toContain('secret');
  expect(saved).not.toContain('"title"');
  expect(cache.exclude).toHaveBeenCalledWith('b1', 'secret');
  expect(cache.retainConversations).toHaveBeenCalledWith('b1', new Set(['a', 'secret']));
});

test('a child conversation opened here stays across refreshes; the sidebar still hides it', async () => {
  const { list } = setup([manifest('a')]);
  await list.refresh('b1');
  list.upsert('b1', manifest('child', { parentConversationId: 'a' }));
  await list.refresh('b1');
  expect(list.find('b1', 'child')?.manifest.parentConversationId).toBe('a');
  expect(list.data('b1').conversations.map((item) => item.id)).toEqual(['a', 'child']);
});

test('the shared read position clears the dot on every device and only moves forward', async () => {
  const { list, status, link, readEvent, setConversations } = setup([
    manifest('read', { lastSequence: 6, readSequence: 6 }),
    manifest('waiting', { lastSequence: 9, readSequence: 4 }),
    manifest('legacy', { lastSequence: 9 }),
  ]);
  status.set({ ...status.get(), version: { name: 'todex-agentd', version: '1', deployment: 'host', pathMappings: [], readSync: 1 } });
  await list.refresh('b1');
  const badge = (id: string) => {
    const item = list.find('b1', id);
    return item && conversationBadge(item, list.seen.get());
  };
  // Never opened here, yet a reply nobody has seen waits; one read elsewhere does not.
  expect(badge('read')).toBeNull();
  expect(badge('waiting')).toBe('unread');
  // No shared position yet (from before read sync): read, as before.
  expect(badge('legacy')).toBeNull();

  // Read on another device.
  readEvent({ conversationId: 'waiting', readSequence: 9 });
  list.flush();
  expect(badge('waiting')).toBeNull();
  // A list answered before that event does not bring the dot back.
  setConversations([manifest('read', { lastSequence: 6, readSequence: 6 }), manifest('waiting', { lastSequence: 9, readSequence: 4 }), manifest('legacy', { lastSequence: 9 })]);
  await list.refresh('b1');
  expect(list.find('b1', 'waiting')?.readSequence).toBe(9);

  // Reading here reports to the backend once, and not what it already holds.
  list.markSeen('b1', 'legacy', 9);
  list.markSeen('b1', 'waiting', 9);
  expect(link.request).toHaveBeenCalledTimes(1);
  expect(link.request).toHaveBeenCalledWith('conversation.read', { conversationId: 'legacy', sequence: 9 });
});

test('backends without read sync keep read positions on the device', async () => {
  const { list, link } = setup([manifest('a', { lastSequence: 9 })]);
  await list.refresh('b1');
  list.markSeen('b1', 'a', 9);
  list.flush();
  expect(list.seen.get()['b1:a']).toBe(9);
  expect(link.request).not.toHaveBeenCalled();
});

test('label colours are kept per device, normalized, cleared and dropped with their conversation', async () => {
  const { list, kv } = setup([manifest('a'), manifest('b')]);
  await list.refresh('b1');
  list.setLabelColor('b1', 'a', '#3B82F6');
  list.setLabelColor('b1', 'b', 'red');
  expect(list.labelColors.get()).toEqual({ 'b1:a': '#3b82f6' });
  expect(kv.setJson).toHaveBeenLastCalledWith('conversations.labelColors.v1', { 'b1:a': '#3b82f6' });
  list.setLabelColor('b1', 'b', '#22c55e');
  list.setLabelColor('b1', 'a', undefined);
  expect(list.labelColors.get()).toEqual({ 'b1:b': '#22c55e' });
  list.remove('b1', 'b');
  expect(list.labelColors.get()).toEqual({});
});
