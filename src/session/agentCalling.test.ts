import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { AgentCallingSettings, ApiKeyCreated, ApiKeySummary, ProviderDescriptor, ProviderKind } from '@todex/protocol/v2';
import {
  AgentCalling,
  apiKeyForm,
  apiKeyFormErrors,
  apiKeyFormValues,
  listedAgents,
  parsePort,
  scopeAllowsAgent,
  scopeModelChoices,
  scopeWithAgent,
  scopeWithAllAgents,
  scopeWithModel,
  scopeWithModelMode,
  type AgentCallingApi,
  type AgentCallingNotice,
} from './agentCalling';

const model = (id: string, isDefault = false) => ({ id, displayName: id.toUpperCase(), description: '', isDefault, supportedReasoningEfforts: [] });
const provider = (id: ProviderKind, available = true, models = [model(`${id}-a`), model(`${id}-b`, true)]): ProviderDescriptor => ({
  id, displayName: id, available, profiles: [], models,
  capabilities: { nativeResume: false, cancel: true, permissions: true, toolEvents: true, nativeSkills: false, nativeMcp: false, managedMcp: false, modelSelection: true },
});

const settings = (patch: Partial<AgentCallingSettings> = {}): AgentCallingSettings => ({
  scope: { agents: null, models: {} },
  mcp: { enabled: true, approval: 'ask', childPermission: 'inherit', injected: true },
  apiListener: { enabled: false, host: '127.0.0.1', port: 7346, listening: false, baseUrl: null, pendingRestart: false },
  limits: { maxConcurrentCalls: 4, maxWaitSecs: 600, defaultWaitSecs: 60 },
  ...patch,
});

const summary = (id: string, patch: Partial<ApiKeySummary> = {}): ApiKeySummary => ({
  id, name: id, prefix: `tdx_${id}`, status: 'active', scopes: {}, approval: 'ask', createdAt: 1, expiresAt: null, lastUsedAt: null, revokedAt: null, ...patch,
});

function notFound(): ConnectionError {
  const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'not found', 'HTTP 404');
  error.httpStatus = 404;
  return error;
}

function fakeApi(overrides: Partial<AgentCallingApi> = {}): AgentCallingApi {
  return {
    getAgentCalling: jest.fn(async () => settings()),
    setAgentCalling: jest.fn(async (update) => settings({ scope: update.scope ?? settings().scope })),
    setApiListener: jest.fn(async (update) => settings({ apiListener: { ...settings().apiListener, ...update, pendingRestart: true } })),
    listApiKeys: jest.fn(async () => ({ keys: [summary('a')] })),
    createApiKey: jest.fn(async (request): Promise<ApiKeyCreated> => ({ ...summary('b', { name: request.name }), key: 'tdx_b_secret' })),
    updateApiKey: jest.fn(async (id, update) => summary(id, { name: update.name ?? id })),
    revokeApiKey: jest.fn(async (id) => ({ id, revoked: true })),
    ...overrides,
  };
}

test('scope edits follow the desktop: all agents, one agent, model limits that never go empty', () => {
  const providers = [provider('codex'), provider('claude-code'), provider('opencode', false)];
  const all = { agents: null, models: {} };
  expect(listedAgents(providers, all).map((item) => item.id)).toEqual(['codex', 'claude-code']);
  // An allowed agent the backend no longer offers stays listed, to be turned off.
  expect(listedAgents(providers, { agents: ['opencode'], models: {} }).map((item) => item.id)).toEqual(['codex', 'claude-code', 'opencode']);

  const listed = listedAgents(providers, all);
  const explicit = scopeWithAllAgents(all, listed, false);
  expect(explicit.agents).toEqual(['codex', 'claude-code']);
  expect(scopeWithAllAgents(explicit, listed, true).agents).toBeNull();
  const noClaude = scopeWithAgent(explicit, listed, 'claude-code', false);
  expect(noClaude.agents).toEqual(['codex']);
  expect(scopeAllowsAgent(noClaude, 'claude-code')).toBe(false);
  expect(scopeAllowsAgent(all, 'claude-code')).toBe(true);

  const codex = provider('codex');
  // "Selected models" starts from the default model.
  const some = scopeWithModelMode(all, codex, 'some');
  expect(some?.models).toEqual({ codex: ['codex-b'] });
  expect(scopeWithModelMode(all, provider('pi', true, []), 'some')).toBeNull();
  expect(some && scopeWithModelMode(some, codex, 'all')?.models).toEqual({});
  const two = some && scopeWithModel(some, 'codex', 'codex-a', true);
  expect(two?.models.codex).toEqual(['codex-b', 'codex-a']);
  // The last model cannot be removed.
  expect(some && scopeWithModel(some, 'codex', 'codex-b', false)).toBeNull();
  // A saved model the backend no longer reports is still offered.
  expect(scopeModelChoices(codex, ['old']).map((item) => item.id)).toEqual(['codex-a', 'codex-b', 'old']);
});

test('the port must be a whole number from 1 to 65535', () => {
  expect(parsePort(' 7346 ')).toBe(7346);
  expect(parsePort('0')).toBeUndefined();
  expect(parsePort('65536')).toBeUndefined();
  expect(parsePort('80a')).toBeUndefined();
  expect(parsePort('')).toBeUndefined();
});

test('the key form checks its fields and builds the request', () => {
  const blank = apiKeyForm();
  expect(blank).toMatchObject({ agentMode: 'all', workspaceMode: 'all', approval: 'ask', expiry: 'never' });
  expect(apiKeyFormErrors(blank).name).toBeDefined();
  expect(apiKeyFormErrors({ ...blank, name: 'x'.repeat(101) }).name).toBeDefined();
  expect(apiKeyFormErrors({ ...blank, name: 'ci', agentMode: 'some' }).agents).toBeDefined();
  expect(apiKeyFormErrors({ ...blank, name: 'ci', workspaceMode: 'some', workspaceText: ' \n' }).workspaces).toBeDefined();
  expect(apiKeyFormErrors({ ...blank, name: 'ci', workspaceMode: 'some', workspaceText: 'relative/path' }).workspaces).toBeDefined();
  expect(apiKeyFormErrors({ ...blank, name: 'ci', workspaceMode: 'some', workspaceText: '/srv/app\nC:\\work' })).toEqual({});

  const form = { ...blank, name: ' ci ', agentMode: 'some' as const, agents: ['codex' as const], workspaceMode: 'some' as const, workspaceText: '/srv/app\n\n /srv/b ', expiry: '7' as const };
  expect(apiKeyFormValues(form, 1000)).toEqual({
    name: 'ci', scopes: { agents: ['codex'], workspaces: ['/srv/app', '/srv/b'] }, approval: 'ask', expiresAt: 1000 + 7 * 86_400_000,
  });
  expect(apiKeyFormValues({ ...blank, name: 'ci' }).expiresAt).toBeNull();

  // Editing a key with an expiry keeps it unless changed.
  const existing = apiKeyForm(summary('k', { scopes: { workspaces: ['/a'] }, expiresAt: 5 }));
  expect(existing).toMatchObject({ workspaceMode: 'some', workspaceText: '/a', expiry: 'keep' });
  expect('expiresAt' in apiKeyFormValues(existing)).toBe(false);
});

test('loading reads settings and keys; a 404 marks the backend too old', async () => {
  const notices: AgentCallingNotice[] = [];
  const page = new AgentCalling(() => fakeApi(), (notice) => notices.push(notice));
  await page.load();
  expect(page.state.get().settings?.mcp.enabled).toBe(true);
  expect(page.state.get().keys?.map((key) => key.id)).toEqual(['a']);

  const old = new AgentCalling(() => fakeApi({ getAgentCalling: jest.fn(async () => { throw notFound(); }) }), () => undefined);
  await old.load();
  expect(old.state.get().settings).toBeNull();

  // Any other failure keeps the last settings, and only shows when there are none.
  let fail = false;
  const flaky = new AgentCalling(() => fakeApi({
    getAgentCalling: jest.fn(async () => { if (fail) throw new Error('offline'); return settings(); }),
    listApiKeys: jest.fn(async () => { throw new Error('offline'); }),
  }), () => undefined);
  await flaky.load();
  fail = true;
  await flaky.load();
  expect(flaky.state.get()).toMatchObject({ loadError: undefined, keys: [] });
  expect(flaky.state.get().settings?.apiListener.port).toBe(7346);
  expect(notices).toEqual([]);
});

test('saves apply the backend\'s answer; a refusal is notified and keeps the settings', async () => {
  const notices: AgentCallingNotice[] = [];
  const api = fakeApi();
  const page = new AgentCalling(() => api, (notice) => notices.push(notice));
  await page.load();
  expect(await page.update({ scope: { agents: ['codex'], models: {} } })).toBe(true);
  expect(page.state.get().settings?.scope.agents).toEqual(['codex']);
  expect(await page.setListener({ port: 9000 })).toBe(true);
  expect(page.state.get().settings?.apiListener).toMatchObject({ port: 9000, pendingRestart: true });
  expect(page.state.get().saving).toBe(false);

  const refusing = new AgentCalling(() => fakeApi({ setAgentCalling: jest.fn(async () => { throw new Error('port in use'); }) }), (notice) => notices.push(notice));
  await refusing.load();
  expect(await refusing.update({ mcp: { enabled: false } })).toBe(false);
  expect(refusing.state.get().settings?.mcp.enabled).toBe(true);
  expect(notices).toEqual([{ status: 'danger', title: 'Could not save the settings', description: 'port in use' }]);
});

test('a created key is listed without its secret; edits and revokes update the list', async () => {
  const notices: AgentCallingNotice[] = [];
  let revokeFails = false;
  const page = new AgentCalling(() => fakeApi({
    revokeApiKey: jest.fn(async (id: string) => { if (revokeFails) throw new Error('opencode'); return { id, revoked: true }; }),
  }), (notice) => notices.push(notice));
  await page.load();

  const created = await page.createKey({ name: 'ci', scopes: {}, approval: 'ask' });
  expect(created.key).toBe('tdx_b_secret');
  const keys = page.state.get().keys ?? [];
  expect(keys.map((key) => key.id)).toEqual(['b', 'a']);
  expect(JSON.stringify(page.state.get())).not.toContain('tdx_b_secret');

  await page.updateKey('a', { name: 'renamed', scopes: {}, approval: 'reject' });
  expect(page.state.get().keys?.find((key) => key.id === 'a')?.name).toBe('renamed');

  expect(await page.revokeKey('b', 42)).toBe(true);
  expect(page.state.get().keys?.find((key) => key.id === 'b')).toMatchObject({ status: 'revoked', revokedAt: 42 });
  revokeFails = true;
  expect(await page.revokeKey('a')).toBe(false);
  expect(page.state.get().keys?.find((key) => key.id === 'a')?.status).toBe('active');
  expect(notices).toEqual([{ status: 'danger', title: 'Could not revoke the key', description: 'opencode' }]);
});
