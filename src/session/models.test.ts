import type { ConversationManifest, ProviderDescriptor, ProviderKind, ProviderModelDescriptor } from '@todex/protocol/v2';
import type { ConversationItem } from './conversations';
import { displayedEffort, effortLabel, familyLabel, groupModels, ModelCatalog, newConversationAgent, permissionModes, resolveRunModes, type PermissionConfig } from './models';

const agent = (id: ProviderKind, available = true): ProviderDescriptor => ({
  id, displayName: id, available, profiles: [], models: [],
  capabilities: { nativeResume: false, cancel: true, permissions: true, toolEvents: true, nativeSkills: false, nativeMcp: false, managedMcp: false, modelSelection: true },
});
const manifest: ConversationManifest = { schemaVersion: 3, id: 'c', provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 0, createdAt: '', updatedAt: '' };
const conversation = (id: string, provider: ProviderKind, workspaceId: string, updatedAt: number, archived = false): ConversationItem => ({
  backendId: 'b1', id, workspaceId, title: '', provider, status: 'idle', lastSequence: 0, createdAt: 0, updatedAt, legacyPlaintext: false, ephemeral: false,
  manifest: { ...manifest, id, provider, ...(archived ? { archivedAt: '2026-01-01T00:00:00Z' } : {}) },
});

test('a new conversation takes the open, then the workspace\'s, then the latest conversation\'s available agent', () => {
  const providers = [agent('codex'), agent('claude-code'), agent('pi'), agent('opencode', false)];
  const conversations = [
    conversation('a', 'claude-code', 'w1', 10),
    conversation('b', 'pi', 'w2', 30),
    conversation('c', 'opencode', 'w1', 50),
    conversation('d', 'codex', 'w1', 60, true),
  ];
  const pick = (activeConversationId: string | null, workspaceId: string) => newConversationAgent({ providers, conversations, activeConversationId, workspaceId });
  expect(pick('b', 'w1')).toBe('pi');
  // Unavailable and archived conversations' agents are skipped.
  expect(pick(null, 'w1')).toBe('claude-code');
  expect(pick(null, 'w3')).toBe('pi');
  expect(newConversationAgent({ providers, conversations: [], activeConversationId: null, workspaceId: 'w1' })).toBe('codex');
  expect(newConversationAgent({ providers: [agent('opencode', false)], conversations, activeConversationId: null, workspaceId: 'w1' })).toBeNull();
});

const config: PermissionConfig = { modes: ['full-access', 'ask', 'auto'], defaultMode: 'auto', supportsPlan: true };

test('modes follow the menu order and only what the agent declares', () => {
  expect(permissionModes(config)).toEqual(['ask', 'auto', 'full-access']);
  expect(permissionModes(undefined)).toEqual([]);
});

test('remembered modes win while the agent still supports them', () => {
  expect(resolveRunModes(config, { permissionMode: 'full-access', workMode: 'plan' })).toEqual({ permissionMode: 'full-access', workMode: 'plan' });
  expect(resolveRunModes(config, { permissionMode: 'accept-edits', workMode: 'plan' })).toEqual({ permissionMode: 'auto', workMode: 'plan' });
  expect(resolveRunModes({ ...config, supportsPlan: false }, { permissionMode: 'ask', workMode: 'plan' })).toEqual({ permissionMode: 'ask', workMode: 'implement' });
});

test('without a usable default the first offered mode applies, and none when the agent offers none', () => {
  expect(resolveRunModes({ modes: ['auto', 'ask'] }, undefined)).toEqual({ permissionMode: 'ask', workMode: 'implement' });
  expect(resolveRunModes(undefined, undefined)).toEqual({ permissionMode: null, workMode: 'implement' });
});

test('run modes are remembered per backend and agent and survive a restart', async () => {
  const saved = new Map<string, unknown>();
  const kv = { getJson: async (key: string) => saved.get(key), setJson: async (key: string, value: unknown) => { saved.set(key, value); }, remove: async () => {} };
  const links = { link: () => undefined, listen: () => () => {} };
  const first = new ModelCatalog(links, kv);
  first.rememberRunModes('b1', 'codex', { permissionMode: 'auto', workMode: 'plan' });
  saved.set('chat.runModes.v1', { ...(saved.get('chat.runModes.v1') as object), 'b1:pi': { permissionMode: 'bogus', workMode: 'plan' } });
  const second = new ModelCatalog(links, kv);
  second.attach();
  await Promise.resolve();
  await Promise.resolve();
  expect(second.rememberedRunModes('b1', 'codex')).toEqual({ permissionMode: 'auto', workMode: 'plan' });
  expect(second.rememberedRunModes('b1', 'pi')).toBeUndefined();
});

const model = (id: string, extra: Partial<ProviderModelDescriptor> = {}): ProviderModelDescriptor => ({
  id, displayName: id, description: '', isDefault: false, supportedReasoningEfforts: [], ...extra,
});

test('the card shows the chosen effort, else the model default, else medium or the first stop', () => {
  const efforts = ['low', 'medium', 'high'];
  expect(displayedEffort(model('m', { supportedReasoningEfforts: efforts }), { model: 'm', reasoningEffort: 'high' })).toBe('high');
  expect(displayedEffort(model('m', { supportedReasoningEfforts: efforts, defaultReasoningEffort: 'low' }), { model: 'm', reasoningEffort: '' })).toBe('low');
  expect(displayedEffort(model('m', { supportedReasoningEfforts: efforts }), { model: 'm', reasoningEffort: '' })).toBe('medium');
  expect(displayedEffort(model('m', { supportedReasoningEfforts: ['minimal', 'high'] }), { model: 'm', reasoningEffort: '' })).toBe('minimal');
  expect(displayedEffort(model('m'), { model: 'm', reasoningEffort: '' })).toBeNull();
  expect(effortLabel('none')).toBe('off');
  expect(effortLabel('extra-high')).toBe('xhigh');
});

test('models with a family group under it in catalog order; the rest stay ungrouped', () => {
  const { ungrouped, families } = groupModels([
    model('default'),
    model('opus', { family: 'opus' }),
    model('sonnet-5', { family: ' Sonnet ' }),
    model('opus-5', { family: 'opus' }),
  ]);
  expect(ungrouped.map((item) => item.id)).toEqual(['default']);
  expect(families.map((group) => [group.family, group.models.map((item) => item.id)])).toEqual([
    ['opus', ['opus', 'opus-5']],
    ['sonnet', ['sonnet-5']],
  ]);
  expect(familyLabel('openai')).toBe('OpenAI');
  expect(familyLabel('opus')).toBe('Opus');
});
