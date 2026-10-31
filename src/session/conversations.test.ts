import type { SecureRequest, SecureTransport } from '@todex/protocol/secureTransport';
import { V2ApiClient, type ConversationManifest } from '@todex/protocol/v2';
import type { KeyValueStore } from '../platform/storage';
import { ConversationList, NONE_WORKSPACE_ID, conversationBadge, workspaceConversations } from './conversations';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import { createStore } from './store';

const manifest = (id: string, extra: Partial<ConversationManifest> = {}): ConversationManifest => ({
  schemaVersion: 3, id, provider: 'codex', ownerId: 'o', workspace: '/w/app', workspaceId: 'ws_app', title: id,
  status: 'idle', lastSequence: 4, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...extra,
});

function setup(conversations: ConversationManifest[]) {
  const json = (value: unknown) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(value)) });
  const transport: SecureTransport = {
    mode: 'v2',
    fetch: async (request: SecureRequest) => {
      if (request.path === '/v2/workspaces') return json({ workspaces: [{ id: 'ws_app', name: 'App', path: '/w/app', sessionId: '', tenantId: 'local', model: '', approvalPolicy: '', sandboxMode: '', createdAt: 0, updatedAt: 0 }] });
      if (request.path === '/v2/conversations') return json({ conversations });
      return { status: 404, headers: {}, body: new Uint8Array() };
    },
    fetchStream: async () => { throw new Error('unused'); },
    openSocket: () => { throw new Error('unused'); },
  };
  const status = createStore<LinkStatus>({ ...INITIAL_LINK_STATUS, phase: 'open' });
  const link: LinkHandle = {
    id: 'b1', status, request: async () => ({}),
    api: () => new V2ApiClient({ serverUrl: 'http://h', transport, historyEncryption: true }),
    fetch: (request) => transport.fetch(request),
  };
  let events: LinkEvents = {};
  const decryptor = { decryptTitle: jest.fn(async (id: string) => (id === 'locked' ? null : `secret ${id}`)) };
  const kv: KeyValueStore = { getJson: async () => null, setJson: async () => undefined, remove: async () => undefined };
  const list = new ConversationList(
    { link: () => link, listen: (listener) => { events = listener; return () => undefined; } },
    { decryptor: async () => decryptor, onUnlocked: () => () => undefined },
    kv,
  );
  list.attach();
  return { list, decryptor, event: (payload: unknown) => events.onMessage?.(link, { type: 'conversation.event', payload: payload as Record<string, unknown> }, {}) };
}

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
  const a = list.find('b1', 'a');
  expect(a?.status).toBe('running');
  expect(a?.lastSequence).toBe(5);
  expect(a && conversationBadge(a, list.seen.get())).toBe('working');

  list.markSeen('b1', 'b', 4);
  event({ conversationId: 'b', sequence: 6, type: 'turn.completed', time: '2026-10-04T00:01:00Z', eventId: 'e2', schemaVersion: 1, payload: {} });
  const b = list.find('b1', 'b');
  expect(b && conversationBadge(b, list.seen.get())).toBe('unread');
  list.markSeen('b1', 'p', 9);
  expect(list.seen.get()['b1:p']).toBeUndefined();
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
