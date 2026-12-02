import type { ConversationControlAction, ConversationManifest, ProviderDescriptor } from '@todex/protocol/v2';
import { ConversationActions, availableActions } from './conversationActions';
import type { BackendConversations, ConversationItem } from './conversations';

const manifest: ConversationManifest = { schemaVersion: 3, id: 'c1', provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 3, createdAt: '', updatedAt: '' };
const item = (extra: Partial<ConversationItem> = {}): ConversationItem => ({
  backendId: 'b1', id: 'c1', workspaceId: 'w', title: 'Fix the build', provider: 'codex', status: 'idle', lastSequence: 3,
  createdAt: 0, updatedAt: 0, legacyPlaintext: false, ephemeral: false, manifest, ...extra,
});
const provider = (controlActions: ConversationControlAction[]): ProviderDescriptor => ({
  id: 'codex', displayName: 'Codex', available: true, profiles: [], models: [],
  capabilities: { nativeResume: false, cancel: true, permissions: true, toolEvents: true, nativeSkills: false, nativeMcp: false, managedMcp: false, modelSelection: true, controlActions },
});

test('fork needs the agent to declare it; private conversations cannot be forked or pinned', () => {
  expect(availableActions(item(), [provider(['fork'])])).toMatchObject({ fork: true, pin: true, rename: true });
  expect(availableActions(item(), [provider([])]).fork).toBe(false);
  expect(availableActions(item({ ephemeral: true }), [provider(['fork'])])).toMatchObject({ fork: false, pin: false });
});

function setup(forkResult: Record<string, unknown> = { conversationId: 'c2' }) {
  const calls: string[] = [];
  const api = {
    updateConversation: jest.fn(async () => ({ ...manifest, titleEnc: { kid: 'k', ct: 'c' } })),
    deleteConversation: jest.fn(async () => undefined),
    getConversation: jest.fn(async (id: string) => ({ ...manifest, id, parentConversationId: 'c1' })),
    cancel: jest.fn(async (id: string) => ({ conversationId: id, accepted: true })),
  };
  const payloads: Record<string, unknown>[] = [];
  const link = {
    request: async (type: string, payload: Record<string, unknown>) => { calls.push(type); payloads.push(payload); return forkResult; },
    api: () => api,
  };
  const list = {
    upsert: jest.fn(),
    remove: jest.fn(),
    rememberTitle: jest.fn(),
    refresh: jest.fn(async () => undefined),
    togglePin: jest.fn(),
    find: jest.fn((_backendId: string, id: string): ConversationItem | undefined => (id === 'c2' ? item({ id: 'c2', lastSequence: 7 }) : undefined)),
    data: jest.fn((): BackendConversations => ({ workspaces: [], conversations: [], loading: false, error: '', loadedAt: 1 })),
  };
  const hooks = { onRemove: jest.fn(), onFork: jest.fn() };
  const actions = new ConversationActions({ link: () => link }, list, hooks);
  return { actions, api, list, calls, payloads, hooks };
}

test('rename stores the manifest and keeps the plaintext title; delete refuses a running conversation', async () => {
  const { actions, api, list, hooks } = setup();
  await actions.rename(item(), '  New title ');
  expect(api.updateConversation).toHaveBeenCalledWith('c1', { title: 'New title' });
  expect(list.rememberTitle).toHaveBeenCalledWith('b1', 'c1', 'New title');
  await expect(actions.delete(item({ status: 'running' }))).rejects.toThrow();
  expect(api.deleteConversation).not.toHaveBeenCalled();
  await actions.delete(item());
  expect(list.remove).toHaveBeenCalledWith('b1', 'c1');
  expect(hooks.onRemove).toHaveBeenCalledWith('b1', 'c1');
});

test('fork returns the new conversation and refreshes the list; a missing id is reported', async () => {
  const { actions, list, calls, hooks } = setup();
  await expect(actions.fork(item())).resolves.toBe('c2');
  expect(calls).toEqual(['conversation.fork']);
  expect(list.refresh).toHaveBeenCalledWith('b1');
  expect(hooks.onFork).toHaveBeenCalledWith('b1', 'c1', 'c2', 7);
  await expect(setup({}).actions.fork(item())).rejects.toThrow();
});

test('a child conversation is read by id once and added to the list; cancel names its turn', async () => {
  const { actions, api, list } = setup();
  await actions.addChild('b1', 'child-1');
  expect(api.getConversation).toHaveBeenCalledWith('child-1');
  expect(list.upsert).toHaveBeenCalledWith('b1', expect.objectContaining({ id: 'child-1', parentConversationId: 'c1' }));
  // Already in the list: nothing to read.
  await actions.addChild('b1', 'c2');
  expect(api.getConversation).toHaveBeenCalledTimes(1);
  await actions.cancelChild('b1', 'child-1', 'turn-3');
  // The calling conversation must still be in a loaded list (the desktop's `parentMissing`).
  await actions.addChild('b1', 'child-2', 'c2');
  expect(api.getConversation).toHaveBeenCalledWith('child-2');
  await expect(actions.addChild('b1', 'child-3', 'gone')).rejects.toThrow('The calling conversation is gone');
  expect(api.getConversation).not.toHaveBeenCalledWith('child-3');
  expect(api.cancel).toHaveBeenCalledWith('child-1', 'turn-3');
});

test('a fork from an earlier reply keeps the history through its turn; a private conversation is refused', async () => {
  const { actions, payloads, calls } = setup();
  await actions.fork(item(), 'turn-2');
  expect(payloads[0]).toEqual({ conversationId: 'c1', title: 'Fix the build · fork', throughTurnId: 'turn-2' });
  await expect(actions.fork(item({ ephemeral: true }))).rejects.toThrow();
  expect(calls).toEqual(['conversation.fork']);
});

test('forgetting drops the conversations and the Agent Calling children they called, then reads the list again', () => {
  const { actions, list, hooks } = setup();
  const child = item({ id: 'child', manifest: { ...manifest, id: 'child', parentConversationId: 'c1' } });
  const grandchild = item({ id: 'grandchild', manifest: { ...manifest, id: 'grandchild', parentConversationId: 'child' } });
  list.data.mockReturnValue({ workspaces: [], conversations: [grandchild, child, item({ id: 'other' })], loading: false, error: '', loadedAt: 1 });
  actions.forgetConversations('b1', ['c1']);
  expect(list.remove.mock.calls.map((call) => call[1]).sort()).toEqual(['c1', 'child', 'grandchild']);
  expect(hooks.onRemove.mock.calls.map((call) => call[1]).sort()).toEqual(['c1', 'child', 'grandchild']);
  expect(list.refresh).toHaveBeenCalledWith('b1');
  actions.forgetConversations('b1', []);
  expect(list.refresh).toHaveBeenCalledTimes(1);
});

test('a delete from the menu forgets through the same path and is marked as deleted here', async () => {
  const { actions, list } = setup();
  expect(actions.wasDeletedHere('b1', 'c1')).toBe(false);
  await actions.delete(item());
  expect(list.refresh).toHaveBeenCalledWith('b1');
  expect(actions.wasDeletedHere('b1', 'c1')).toBe(true);
  expect(actions.wasDeletedHere('b2', 'c1')).toBe(false);
});
