import type { ConversationControlAction, ConversationManifest, ProviderDescriptor } from '@todex/protocol/v2';
import { ConversationActions, availableActions } from './conversationActions';
import type { ConversationItem } from './conversations';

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
  };
  const link = {
    request: async (type: string) => { calls.push(type); return forkResult; },
    api: () => api,
  };
  const list = {
    upsert: jest.fn(),
    remove: jest.fn(),
    rememberTitle: jest.fn(),
    refresh: jest.fn(async () => undefined),
    togglePin: jest.fn(),
    find: jest.fn(() => item({ id: 'c2', lastSequence: 7 })),
  };
  const hooks = { onRemove: jest.fn(), onFork: jest.fn() };
  const actions = new ConversationActions({ link: () => link }, list, hooks);
  return { actions, api, list, calls, hooks };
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
