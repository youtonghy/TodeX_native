import type { ConversationManifest, ProviderCapabilities } from '@todex/protocol/v2';
import { t } from '../i18n';
import { promptFields } from './chat';
import { createPrivateConversation, privateDefaultProvider, providerPrivateMode, sendPrivateMessage } from './privateConversations';

const caps = (privateConversations?: 'native' | 'scrubbed'): ProviderCapabilities => ({
  nativeResume: true, cancel: true, permissions: true, toolEvents: true, nativeSkills: false, nativeMcp: false, managedMcp: false, modelSelection: true,
  ...(privateConversations ? { privateConversations } : {}),
});
const manifest: ConversationManifest = { schemaVersion: 3, id: 'p1', provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 0, createdAt: '', updatedAt: '' };

test('only agents that declare a private mode can start one; the suggestion wins when it can', () => {
  expect(providerPrivateMode({ capabilities: caps('native') })).toBe('native');
  expect(providerPrivateMode({ capabilities: caps() })).toBeNull();
  const providers = [{ id: 'grok-build' as const, capabilities: caps() }, { id: 'pi' as const, capabilities: caps('native') }, { id: 'omp' as const, capabilities: caps('scrubbed') }];
  expect(privateDefaultProvider(providers, 'omp')).toBe('omp');
  expect(privateDefaultProvider(providers, 'grok-build')).toBe('pi');
  expect(privateDefaultProvider([providers[0]], 'grok-build')).toBeUndefined();
});

test('a private conversation is created with ephemeral; one the backend made ordinary is deleted again', async () => {
  const api = {
    createConversation: jest.fn(async (): Promise<ConversationManifest> => ({ ...manifest, ephemeral: true })),
    deleteConversation: jest.fn(async () => undefined),
  };
  await expect(createPrivateConversation(api, { provider: 'codex', workspace: '/w' })).resolves.toMatchObject({ id: 'p1', ephemeral: true });
  expect(api.createConversation).toHaveBeenCalledWith({ provider: 'codex', workspace: '/w', ephemeral: true });
  expect(api.deleteConversation).not.toHaveBeenCalled();

  api.createConversation.mockResolvedValueOnce(manifest);
  await expect(createPrivateConversation(api, { provider: 'codex', workspace: '/w' })).rejects.toThrow(t('private.backendUnsupported'));
  expect(api.deleteConversation).toHaveBeenCalledWith('p1');
});

test('a private send creates the conversation titled by the message, then prompts it with the composer fields', async () => {
  const calls: unknown[] = [];
  const api = {
    createConversation: async (input: unknown) => { calls.push(input); return { ...manifest, ephemeral: true }; },
    deleteConversation: async () => { throw new Error('unused'); },
  };
  const request = async (type: string, payload: Record<string, unknown>) => { calls.push({ type, payload }); return {}; };
  const fields = promptFields('hi there', { model: 'gpt', permissionMode: 'auto', skills: [] });
  const created = await sendPrivateMessage(api, request, { provider: 'codex', workspace: '/w', title: 'hi there', fields });
  expect(created.id).toBe('p1');
  expect(calls).toEqual([
    { provider: 'codex', workspace: '/w', ephemeral: true, title: 'hi there' },
    { type: 'conversation.prompt', payload: { conversationId: 'p1', text: 'hi there', model: 'gpt', permissionMode: 'auto' } },
  ]);
});

test('a private send to a backend that cannot keep it private sends nothing', async () => {
  const sent: string[] = [];
  const api = {
    createConversation: async () => manifest,
    deleteConversation: async () => undefined,
  };
  await expect(sendPrivateMessage(api, async (type) => { sent.push(type); return {}; }, { provider: 'codex', workspace: '/w', fields: { text: 'x' } }))
    .rejects.toThrow(t('private.backendUnsupported'));
  expect(sent).toEqual([]);
});
