import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import { AGENT_PROVIDER_TRANSFER_FORMAT, type AgentProviderBucket, type AgentProviderProfile, type AgentProviderTransfer } from '@todex/protocol/v2';
import {
  AgentProviderAccounts,
  MASKED_SECRET,
  refreshAfterAgentProviderChange,
  type ActiveConversationForRestart,
  adoptSource,
  apiKindOptions,
  buildSettingsConfig,
  claudeUnmanagedKeys,
  defaultEfforts,
  emptyModelEntry,
  extractFormValues,
  modelIdsFromText,
  storedModelEntries,
  validateModelEntry,
  validateModelForm,
  isClaudeManagedKey,
  parseProviderTransfer,
  parseSettingsConfig,
  transferFileName,
  transferJson,
  initialFormValues,
  providerBaseUrl,
  providerInput,
  providerModelIds,
  shownSecret,
  typedSecret,
  type AccountsNotice,
  type AgentProvidersApi,
} from './agentProviders';

const profile = (settingsConfig: Record<string, unknown>, patch: Partial<AgentProviderProfile> = {}): AgentProviderProfile => ({
  id: 'p1', name: 'Relay', settingsConfig, createdAt: 0, updatedAt: 0, ...patch,
});

test('an untouched masked key is written back as the mask (Claude Code)', () => {
  const stored = profile({ env: { ANTHROPIC_BASE_URL: 'https://a', ANTHROPIC_AUTH_TOKEN: MASKED_SECRET, ANTHROPIC_MODEL: 'opus' }, permissions: { allow: [] } }, { notes: 'team' });
  const form = initialFormValues('claude-code', stored);
  expect(form).toMatchObject({ name: 'Relay', baseUrl: 'https://a', apiKey: MASKED_SECRET, model: 'opus' });
  // The input shows nothing for the mask; emptying it again keeps the stored key.
  expect(shownSecret(form.apiKey)).toBe('');
  expect(typedSecret('', true)).toBe(MASKED_SECRET);
  const input = providerInput('claude-code', { ...form, baseUrl: 'https://b' }, stored);
  expect(input).toEqual({
    name: 'Relay',
    notes: 'team',
    settingsConfig: { env: { ANTHROPIC_BASE_URL: 'https://b', ANTHROPIC_AUTH_TOKEN: MASKED_SECRET, ANTHROPIC_MODEL: 'opus' }, permissions: { allow: [] } },
  });
  // A typed key replaces it; a cleared key removes the credential.
  expect(providerInput('claude-code', { ...form, apiKey: typedSecret('sk-new', true) }, stored).settingsConfig).toMatchObject({ env: { ANTHROPIC_AUTH_TOKEN: 'sk-new' } });
  const cleared = providerInput('claude-code', { ...form, apiKey: '' }, stored).settingsConfig;
  expect(cleared).toEqual({ env: { ANTHROPIC_BASE_URL: 'https://a', ANTHROPIC_MODEL: 'opus' }, permissions: { allow: [] } });
});

test('Codex keeps the masked auth and patches only the edited TOML values', () => {
  const config = 'model_provider = "relay"\nmodel = "gpt-5"\nmodel_reasoning_effort = "high"\n\n[model_providers.relay]\nname = "Relay"\nbase_url = "https://a/v1"\nwire_api = "responses"\n';
  const stored = profile({ auth: { OPENAI_API_KEY: MASKED_SECRET }, config });
  const form = initialFormValues('codex', stored);
  expect(form).toMatchObject({ baseUrl: 'https://a/v1', model: 'gpt-5', apiKey: MASKED_SECRET, reasoningEffort: 'high' });
  const { settingsConfig } = providerInput('codex', { ...form, model: 'gpt-5.5' }, stored);
  expect(settingsConfig.auth).toEqual({ OPENAI_API_KEY: MASKED_SECRET });
  expect(settingsConfig.config).toContain('model = "gpt-5.5"');
  expect(settingsConfig.config).toContain('model_reasoning_effort = "high"');
  expect(settingsConfig.config).toContain('wire_api = "responses"');
  expect(providerModelIds('codex', settingsConfig)).toEqual(['gpt-5.5']);
  expect(providerBaseUrl('codex', settingsConfig)).toBe('https://a/v1');
});

test('Pi keeps each model entry it does not edit and adds new ones', () => {
  const stored = profile({ baseUrl: 'https://a', apiKey: MASKED_SECRET, api: 'openai-completions', models: [{ id: 'm1', name: 'One', contextWindow: 1000, extra: true }] });
  const form = initialFormValues('pi', stored);
  const { settingsConfig } = providerInput('pi', { ...form, models: [...form.models, emptyModelEntry('m2')] }, stored);
  expect(settingsConfig).toMatchObject({ apiKey: MASKED_SECRET, api: 'openai-completions', models: [{ id: 'm1', name: 'One', contextWindow: 1000, extra: true }, { id: 'm2' }] });
  expect(apiKindOptions('pi', 'custom-api')).toContain('custom-api');
  expect(initialFormValues('deepseek-harness').apiKind).toBe('openai-completions');
});

test('Pi reads and writes input types and prices, keeping other cost keys', () => {
  const stored = profile({ models: [{ id: 'm1', input: ['text', 'audio'], cost: { input: 1, output: 2, tiers: [{ upTo: 1 }] } }, { id: 'm2' }] });
  const form = extractFormValues('pi', stored);
  expect(form.models[0]).toMatchObject({ imageInput: false, cost: { input: '1', output: '2', cacheRead: '', cacheWrite: '' } });
  // Undeclared input types stay undeclared until the image toggle is touched.
  expect(form.models[1]).toMatchObject({ imageInput: null, cost: { input: '', output: '', cacheRead: '', cacheWrite: '' } });
  const [m1, m2] = form.models;
  const models = [
    { ...m1, imageInput: true, cost: { ...m1.cost, output: '', cacheRead: '0.5' } },
    m2,
  ];
  const written = buildSettingsConfig('pi', { ...form, models }, stored).models;
  expect(written).toEqual([
    { id: 'm1', input: ['text', 'image', 'audio'], cost: { input: 1, cacheRead: 0.5, tiers: [{ upTo: 1 }] } },
    { id: 'm2' },
  ]);
  // Clearing every price drops `cost`.
  const cleared = buildSettingsConfig('pi', { ...form, models: [{ ...m1, cost: { input: '', output: '', cacheRead: '', cacheWrite: '' } }] }, stored).models;
  expect(cleared).toEqual([{ id: 'm1', input: ['text', 'audio'] }]);
});

test('OpenCode writes input types under modalities and prices with snake keys', () => {
  const stored = profile({ models: { m1: { limit: { context: 1000, output: 100 } } } });
  const form = extractFormValues('opencode', stored);
  const model = { ...form.models[0], imageInput: true, cost: { input: '', output: '3', cacheRead: '', cacheWrite: '0.25' } };
  const written = buildSettingsConfig('opencode', { ...form, models: [model] }, stored).models;
  expect(written).toEqual({
    m1: { limit: { context: 1000, output: 100 }, modalities: { input: ['text', 'image'], output: ['text'] }, cost: { input: 0, output: 3, cache_write: 0.25 } },
  });
  expect(extractFormValues('opencode', { settingsConfig: { models: written } }).models[0]).toMatchObject({
    imageInput: true, cost: { input: '0', output: '3', cacheRead: '', cacheWrite: '0.25' },
  });
});

test('a model row is checked on its own, with prices only where the agent reads them', () => {
  const model = { ...emptyModelEntry('m1'), cost: { input: '-1', output: '', cacheRead: '', cacheWrite: '' } };
  expect(validateModelEntry('pi', model)).toBe('ap.invalidCost');
  // DeepSeek Harness has no prices, so a stray value is not an error there.
  expect(validateModelEntry('deepseek-harness', model)).toBeNull();
  expect(validateModelEntry('pi', { ...model, cost: { ...model.cost, input: '0.15' } })).toBeNull();
  expect(validateModelEntry('omp', { ...emptyModelEntry('m1'), maxTokens: '1.5' })).toBe('ap.invalidNumber');
  // OpenCode needs context and output together, unless the stored limit completes the pair.
  const half = { ...emptyModelEntry('m1'), contextWindow: '2000' };
  expect(validateModelEntry('opencode', half)).toBe('ap.outputRequired');
  const stored = profile({ models: { m1: { limit: { context: 1000, output: 100 } } } });
  expect(validateModelEntry('opencode', half, storedModelEntries('opencode', stored).m1)).toBeNull();
  expect(validateModelForm('opencode', { ...extractFormValues('opencode', stored), models: [half] }, stored)).toBeNull();
  expect(validateModelForm('pi', { ...extractFormValues('pi'), models: [emptyModelEntry('ok'), model] })).toBe('ap.invalidCost');
  expect(storedModelEntries('pi', profile({ models: [{ id: 'a', x: 1 }, { name: 'no id' }] }))).toEqual({ a: { id: 'a', x: 1 } });
  expect(defaultEfforts('deepseek-harness')).toEqual(['off', 'minimal', 'low', 'medium', 'high']);
  expect(defaultEfforts('opencode')).toEqual(['low', 'medium', 'high']);
  expect(modelIdsFromText('a, b\nc  d')).toEqual(['a', 'b', 'c', 'd']);
});

const bucket = (patch: Partial<AgentProviderBucket> = {}): AgentProviderBucket => ({
  agent: 'claude-code', mode: 'exclusive', currentProviderId: null, providers: [profile({})], live: { kind: 'exclusive', configured: false, config: null, matchesCurrent: false }, ...patch,
});

const unused: Pick<AgentProvidersApi, 'importLiveAgentProvider' | 'exportAgentProviders' | 'importAgentProviders' | 'previewAgentProviderModels'> = {
  importLiveAgentProvider: jest.fn(async () => bucket()),
  exportAgentProviders: jest.fn(async () => { throw new Error('unused'); }),
  importAgentProviders: jest.fn(async () => bucket()),
  previewAgentProviderModels: jest.fn(async () => ({ models: [] })),
};

test('accounts load, activate, save and delete, reporting each outcome', async () => {
  const api: AgentProvidersApi = {
    listAgentProviders: jest.fn(async () => ({ agents: { 'claude-code': bucket() }, updatedAt: 0 })),
    activateAgentProvider: jest.fn(async () => bucket({ currentProviderId: 'p1' })),
    upsertAgentProvider: jest.fn(async () => bucket({ providers: [profile({}), profile({}, { id: 'p2' })] })),
    deleteAgentProvider: jest.fn(async () => { throw new Error('busy'); }),
    ...unused,
  };
  const notices: AccountsNotice[] = [];
  const accounts = new AgentProviderAccounts(() => api, (notice) => notices.push(notice));
  await accounts.refresh();
  expect(accounts.bucket('claude-code')?.providers).toHaveLength(1);
  await expect(accounts.activate('claude-code', 'p1')).resolves.toBe(true);
  expect(accounts.bucket('claude-code')?.currentProviderId).toBe('p1');
  await accounts.save('claude-code', 'p2', { name: 'Two', settingsConfig: {} });
  expect(accounts.bucket('claude-code')?.providers).toHaveLength(2);
  await expect(accounts.remove('claude-code', 'p2')).resolves.toBe(false);
  expect(notices.map((notice) => notice.status)).toEqual(['success', 'success', 'danger']);
  expect(notices[2]?.title).toBe('busy');
  expect(accounts.state.get().busy).toBeUndefined();
});

test('a backend that cannot be reached reports it without a request', async () => {
  const accounts = new AgentProviderAccounts(() => null, () => undefined);
  await accounts.refresh();
  expect(accounts.state.get()).toMatchObject({ loading: false, error: expect.any(String) });
});

const transfer = (patch: Partial<AgentProviderTransfer> = {}): AgentProviderTransfer => ({
  format: AGENT_PROVIDER_TRANSFER_FORMAT,
  version: 1,
  agent: 'claude-code',
  exportedAt: 1700000000000,
  providers: [{ id: 'relay', name: 'Relay', settingsConfig: { env: { ANTHROPIC_AUTH_TOKEN: 'sk-clear' } }, notes: 'team' }],
  ...patch,
});

test('an export round-trips through the file the desktop writes, and the import checks format and agent', () => {
  const file = transferJson(transfer());
  expect(file.endsWith('\n')).toBe(true);
  const parsed = parseProviderTransfer(file, 'claude-code');
  expect(parsed).toEqual({ ok: true, transfer: transfer() });
  expect(parseProviderTransfer(file, 'codex')).toEqual({ ok: false, error: expect.stringContaining('Claude Code') });
  expect(parseProviderTransfer('{"format":"other","providers":[]}', 'claude-code')).toMatchObject({ ok: false });
  expect(parseProviderTransfer('not json', 'claude-code')).toMatchObject({ ok: false });
  // A provider without an id or name makes the whole file invalid.
  expect(parseProviderTransfer(JSON.stringify({ ...transfer(), providers: [{ name: 'No id', settingsConfig: {} }] }), 'claude-code')).toMatchObject({ ok: false });
  expect(transferFileName('pi', new Date(2026, 0, 2, 3, 4, 5))).toBe('todex-pi-providers-20260102-030405.json');
});

test('export reads the providers for the share sheet; import upserts the parsed file and reports the count', async () => {
  const api: AgentProvidersApi = {
    ...unused,
    listAgentProviders: jest.fn(async () => ({ agents: { 'claude-code': bucket() }, updatedAt: 0 })),
    activateAgentProvider: jest.fn(async () => bucket()),
    upsertAgentProvider: jest.fn(async () => bucket()),
    deleteAgentProvider: jest.fn(async () => undefined),
    exportAgentProviders: jest.fn(async () => transfer()),
    importAgentProviders: jest.fn(async () => bucket({ providers: [profile({}), profile({}, { id: 'relay' })] })),
  };
  const notices: AccountsNotice[] = [];
  const accounts = new AgentProviderAccounts(() => api, (notice) => notices.push(notice));
  await expect(accounts.exportProviders('claude-code')).resolves.toEqual(transfer());
  // Exporting itself says nothing; the screen reports once the file was shared.
  expect(notices).toEqual([]);
  await expect(accounts.importProviders('claude-code', transfer())).resolves.toBe(true);
  expect(api.importAgentProviders).toHaveBeenCalledWith('claude-code', transfer());
  expect(accounts.bucket('claude-code')?.providers).toHaveLength(2);
  expect(notices).toEqual([{ status: 'success', title: 'Imported 1 provider' }]);
  // A failed export reports the backend's message and hands nothing on.
  api.exportAgentProviders = jest.fn(async () => { throw new Error('denied'); });
  await expect(accounts.exportProviders('claude-code')).resolves.toBeNull();
  expect(notices.at(-1)).toEqual({ status: 'danger', title: 'denied' });
});

test('adopting imports the live provider first, a 409 meaning it is already stored', async () => {
  const conflict = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'exists', 'HTTP 409');
  conflict.httpStatus = 409;
  const calls: string[] = [];
  const api: AgentProvidersApi = {
    ...unused,
    listAgentProviders: jest.fn(async () => ({ agents: {}, updatedAt: 0 })),
    activateAgentProvider: jest.fn(async () => bucket()),
    deleteAgentProvider: jest.fn(async () => undefined),
    importLiveAgentProvider: jest.fn(async () => { calls.push('import'); throw conflict; }),
    upsertAgentProvider: jest.fn(async () => { calls.push('upsert'); return bucket({ agent: 'pi', mode: 'additive' }); }),
  };
  const accounts = new AgentProviderAccounts(() => api, () => undefined);
  await expect(accounts.save('pi', 'relay', { name: 'Relay', settingsConfig: {} }, true)).resolves.toBe(true);
  expect(calls).toEqual(['import', 'upsert']);
  // Other import failures stop the save.
  api.importLiveAgentProvider = jest.fn(async () => { throw new Error('bad'); });
  await expect(accounts.save('pi', 'relay', { name: 'Relay', settingsConfig: {} }, true)).resolves.toBe(false);
  expect(calls).toEqual(['import', 'upsert']);
  // A live config that differs from the current provider is stored as "imported".
  api.importLiveAgentProvider = jest.fn(async () => bucket());
  await accounts.importLive('claude-code');
  expect(api.importLiveAgentProvider).toHaveBeenCalledWith('claude-code', 'imported', 'Imported');
});

test('the adopt source and the JSON mode keep masked secrets as they came', () => {
  const node = { name: ' Relay ', baseUrl: 'https://a', apiKey: MASKED_SECRET, models: [{ id: 'm1' }] };
  const source = adoptSource('relay', node);
  expect(source).toEqual({ name: 'Relay', settingsConfig: node });
  expect(adoptSource('bare', null)).toEqual({ name: 'bare', settingsConfig: {} });
  const form = initialFormValues('pi', source);
  expect(providerInput('pi', form, source).settingsConfig).toMatchObject({ apiKey: MASKED_SECRET, baseUrl: 'https://a' });
  // JSON mode sends the text as written: the mask stays a mask.
  const text = JSON.stringify(providerInput('pi', form, source).settingsConfig, null, 2);
  expect(parseSettingsConfig(text)).toMatchObject({ apiKey: MASKED_SECRET });
  expect(parseSettingsConfig('[1]')).toBeNull();
  expect(parseSettingsConfig('{')).toBeNull();
});

test('Claude Code keys a provider profile owns', () => {
  expect(isClaudeManagedKey('env', 'ANTHROPIC_BASE_URL')).toBe(true);
  expect(isClaudeManagedKey('env', 'CLAUDE_CODE_USE_BEDROCK')).toBe(true);
  expect(isClaudeManagedKey('env', 'HTTP_PROXY')).toBe(false);
  expect(claudeUnmanagedKeys({ model: 'opus', permissions: {}, env: { ANTHROPIC_MODEL: 'x', DEBUG: '1' } })).toEqual(['permissions', 'env.DEBUG']);
});

test('model previews go out under the editor\'s id, or "preview" before it has one', async () => {
  const api: AgentProvidersApi = {
    ...unused,
    listAgentProviders: jest.fn(async () => ({ agents: {}, updatedAt: 0 })),
    activateAgentProvider: jest.fn(async () => bucket()),
    upsertAgentProvider: jest.fn(async () => bucket()),
    deleteAgentProvider: jest.fn(async () => undefined),
    previewAgentProviderModels: jest.fn(async () => ({ models: [{ id: 'm1', name: 'M1' }] })),
  };
  const accounts = new AgentProviderAccounts(() => api, () => undefined);
  await expect(accounts.previewModels('pi', '', { apiKey: MASKED_SECRET })).resolves.toEqual([{ id: 'm1', name: 'M1' }]);
  expect(api.previewAgentProviderModels).toHaveBeenCalledWith('pi', 'preview', { apiKey: MASKED_SECRET });
});

test('AgentProviderAccounts tracks saved changes per agent and consumes them once', async () => {
  const api: AgentProvidersApi = {
    ...unused,
    listAgentProviders: jest.fn(async () => ({ agents: {}, updatedAt: 0 })),
    activateAgentProvider: jest.fn(async () => bucket({ agent: 'codex' })),
    upsertAgentProvider: jest.fn(async () => bucket({ agent: 'codex' })),
    deleteAgentProvider: jest.fn(async () => undefined),
    previewAgentProviderModels: jest.fn(async () => ({ models: [] })),
  };
  const accounts = new AgentProviderAccounts(() => api, () => undefined);
  expect(accounts.consumeChanged('codex')).toBe(false);
  await accounts.activate('codex', 'p1');
  expect(accounts.consumeChanged('codex')).toBe(true);
  expect(accounts.consumeChanged('codex')).toBe(false);
});

describe('refreshAfterAgentProviderChange', () => {
  const activeIdle: ActiveConversationForRestart = {
    conversationId: 'c1',
    ephemeral: false,
    archived: false,
    busy: false,
    runtimeStop: true,
    regionBlocked: false,
    linkEpoch: 3,
  };

  it('restarts idle connections, clears warm throttle, re-warms active conversation and notifies', async () => {
    const notices: AccountsNotice[] = [];
    const invalidateModels = jest.fn();
    const clearWarm = jest.fn();
    const warm = jest.fn();
    const stopConversationRuntime = jest.fn(async () => undefined);
    const result = await refreshAfterAgentProviderChange('b1', 'claude-code', {
      invalidateModels,
      restartIdle: async () => ({ restarted: true, stoppedCount: 2, skippedBusy: false }),
      stopConversationRuntime,
      matchingConversationIds: () => ['c1', 'c2'],
      activeConversation: () => activeIdle,
      clearWarm,
      warm,
      notify: (notice) => notices.push(notice),
    });
    expect(result).toEqual({ restarted: true, stoppedCount: 2, skippedBusy: false });
    expect(invalidateModels).toHaveBeenCalledWith('b1', 'claude-code');
    expect(clearWarm).toHaveBeenCalledWith('b1', ['c1', 'c2']);
    expect(warm).toHaveBeenCalledWith('b1', 'c1', 3);
    expect(stopConversationRuntime).not.toHaveBeenCalled();
    expect(notices[0]?.status).toBe('success');
  });

  it('notifies skippedBusy without warming when the agent is busy', async () => {
    const notices: AccountsNotice[] = [];
    const warm = jest.fn();
    await refreshAfterAgentProviderChange('b1', 'codex', {
      invalidateModels: jest.fn(),
      restartIdle: async () => ({ restarted: false, stoppedCount: 0, skippedBusy: true }),
      stopConversationRuntime: jest.fn(async () => undefined),
      matchingConversationIds: () => ['c1'],
      activeConversation: () => ({ ...activeIdle, busy: true }),
      clearWarm: jest.fn(),
      warm,
      notify: (notice) => notices.push(notice),
    });
    expect(warm).not.toHaveBeenCalled();
    expect(notices[0]?.status).toBe('default');
  });

  it('falls back to conversation.runtime.stop on 404 from an older backend', async () => {
    const notices: AccountsNotice[] = [];
    const stopConversationRuntime = jest.fn(async () => undefined);
    const warm = jest.fn();
    const result = await refreshAfterAgentProviderChange('b1', 'pi', {
      invalidateModels: jest.fn(),
      restartIdle: async () => { throw new ConnectionError(ConnectionErrorType.PROTOCOL_MISMATCH, 'Not found', 'HTTP 404 NOT_FOUND'); },
      stopConversationRuntime,
      matchingConversationIds: () => ['c1'],
      activeConversation: () => activeIdle,
      clearWarm: jest.fn(),
      warm,
      notify: (notice) => notices.push(notice),
    });
    expect(stopConversationRuntime).toHaveBeenCalledWith('b1', 'c1');
    expect(result).toEqual({ restarted: true, stoppedCount: 1, skippedBusy: false });
    expect(warm).toHaveBeenCalledWith('b1', 'c1', 3);
    expect(notices[0]?.status).toBe('success');
  });

  it('logs and returns null on non-404 errors without notifying or warming', async () => {
    const notices: AccountsNotice[] = [];
    const warn = jest.fn();
    const warm = jest.fn();
    const result = await refreshAfterAgentProviderChange('b1', 'codex', {
      invalidateModels: jest.fn(),
      restartIdle: async () => { throw new Error('network down'); },
      stopConversationRuntime: jest.fn(async () => undefined),
      matchingConversationIds: () => ['c1'],
      activeConversation: () => activeIdle,
      clearWarm: jest.fn(),
      warm,
      notify: (notice) => notices.push(notice),
      warn,
    });
    expect(result).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect(warm).not.toHaveBeenCalled();
    expect(notices).toHaveLength(0);
  });
});
