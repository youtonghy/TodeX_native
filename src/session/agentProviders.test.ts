import type { AgentProviderBucket, AgentProviderProfile } from '@todex/protocol/v2';
import {
  AgentProviderAccounts,
  MASKED_SECRET,
  apiKindOptions,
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
  const { settingsConfig } = providerInput('pi', { ...form, models: [...form.models, { id: 'm2', name: '', contextWindow: '', maxTokens: '', reasoning: false, efforts: [] }] }, stored);
  expect(settingsConfig).toMatchObject({ apiKey: MASKED_SECRET, api: 'openai-completions', models: [{ id: 'm1', name: 'One', contextWindow: 1000, extra: true }, { id: 'm2' }] });
  expect(apiKindOptions('pi', 'custom-api')).toContain('custom-api');
  expect(initialFormValues('deepseek-harness').apiKind).toBe('openai-completions');
});

const bucket = (patch: Partial<AgentProviderBucket> = {}): AgentProviderBucket => ({
  agent: 'claude-code', mode: 'exclusive', currentProviderId: null, providers: [profile({})], live: { kind: 'exclusive', configured: false, config: null, matchesCurrent: false }, ...patch,
});

test('accounts load, activate, save and delete, reporting each outcome', async () => {
  const api: AgentProvidersApi = {
    listAgentProviders: jest.fn(async () => ({ agents: { 'claude-code': bucket() }, updatedAt: 0 })),
    activateAgentProvider: jest.fn(async () => bucket({ currentProviderId: 'p1' })),
    upsertAgentProvider: jest.fn(async () => bucket({ providers: [profile({}), profile({}, { id: 'p2' })] })),
    deleteAgentProvider: jest.fn(async () => { throw new Error('busy'); }),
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
