import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { AgentCallingSettings, AgentPreset, AgentPresetInput, ProviderDescriptor } from '@todex/protocol/v2';
import {
  AgentPresets,
  StaleAgentPresetError,
  agentPresetWarning,
  presetAvatarTint,
  presetInput,
  presetNameError,
  type AgentPresetsApi,
} from './agentPresets';

const preset = (patch: Partial<AgentPreset> = {}): AgentPreset => ({
  id: 'p1', name: 'Designer', description: '', systemPrompt: '', agent: null, model: null, reasoningEffort: null,
  avatar: null, revision: 1, updatedAt: 1, ...patch,
});

const httpError = (status: number) => {
  const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, `HTTP ${status}`, `HTTP ${status}`);
  error.httpStatus = status;
  return error;
};

const input: AgentPresetInput = { name: 'Designer', description: '', systemPrompt: '', agent: null, model: null, reasoningEffort: null };

function fakeApi(overrides: Partial<AgentPresetsApi> = {}) {
  const api = {
    listAgentPresets: jest.fn<ReturnType<AgentPresetsApi['listAgentPresets']>, []>(async () => ({ presets: [preset()] })),
    createAgentPreset: jest.fn<ReturnType<AgentPresetsApi['createAgentPreset']>, [AgentPresetInput]>(async (body) => preset({ ...body, id: 'p2', avatar: null })),
    updateAgentPreset: jest.fn<ReturnType<AgentPresetsApi['updateAgentPreset']>, [string, number, AgentPresetInput]>(async (id, revision, body) => preset({ ...body, id, revision: revision + 1 })),
    deleteAgentPreset: jest.fn<ReturnType<AgentPresetsApi['deleteAgentPreset']>, [string]>(async () => undefined),
    getAgentCalling: jest.fn<ReturnType<AgentPresetsApi['getAgentCalling']>, []>(async () => { throw httpError(404); }),
    ...overrides,
  };
  return api;
}

test('lists presets, creates, updates with the revision and deletes', async () => {
  const api = fakeApi();
  const presets = new AgentPresets(() => api);
  await presets.refresh();
  expect(presets.state.get()).toEqual({ presets: [preset()], loadError: null, calling: null });

  await presets.create({ ...input, name: 'Reviewer' });
  expect(presets.state.get().presets?.map((item) => item.id)).toEqual(['p1', 'p2']);

  await presets.update('p1', { ...input, name: 'Designer 2' });
  expect(api.updateAgentPreset).toHaveBeenCalledWith('p1', 1, { ...input, name: 'Designer 2' });
  expect(presets.state.get().presets?.[0]).toMatchObject({ name: 'Designer 2', revision: 2 });

  await presets.remove('p2');
  expect(api.deleteAgentPreset).toHaveBeenCalledWith('p2');
  expect(presets.state.get().presets?.map((item) => item.id)).toEqual(['p1']);
});

test('a stale revision reloads the list and reports the conflict', async () => {
  const list = jest.fn(async () => ({ presets: [preset()] }));
  const api = fakeApi({ listAgentPresets: list, updateAgentPreset: jest.fn(async () => { throw httpError(409); }) });
  const presets = new AgentPresets(() => api);
  await presets.refresh();
  list.mockResolvedValueOnce({ presets: [preset({ name: 'Edited elsewhere', revision: 4 })] });
  await expect(presets.update('p1', input)).rejects.toBeInstanceOf(StaleAgentPresetError);
  expect(presets.state.get().presets?.[0]).toMatchObject({ name: 'Edited elsewhere', revision: 4 });
});

test('a backend without presets answers 404; other read failures keep their message', async () => {
  const old = new AgentPresets(() => fakeApi({ listAgentPresets: jest.fn(async () => { throw httpError(404); }) }));
  await old.refresh();
  expect(old.state.get().presets).toBeNull();

  const failing = new AgentPresets(() => fakeApi({ listAgentPresets: jest.fn(async () => { throw httpError(500); }) }));
  await failing.refresh();
  expect(failing.state.get()).toMatchObject({ presets: undefined, loadError: 'HTTP 500' });
});

test('other update and delete failures pass through unchanged', async () => {
  const api = fakeApi({
    updateAgentPreset: jest.fn(async () => { throw httpError(400); }),
    deleteAgentPreset: jest.fn(async () => { throw httpError(404); }),
  });
  const presets = new AgentPresets(() => api);
  await presets.refresh();
  await expect(presets.update('p1', input)).rejects.toMatchObject({ httpStatus: 400 });
  await expect(presets.remove('p1')).rejects.toMatchObject({ httpStatus: 404 });
  expect(presets.state.get().presets).toHaveLength(1);
});

test('the request body drops unlocked fields and keeps a stored avatar', () => {
  const form = { name: ' Designer ', description: ' d ', systemPrompt: 'p', agent: null, model: 'm', reasoningEffort: 'high' };
  expect(presetInput(form, undefined)).toEqual({ name: 'Designer', description: 'd', systemPrompt: 'p', agent: null, model: null, reasoningEffort: null });
  expect(presetInput({ ...form, agent: 'codex', model: null }, undefined)).toMatchObject({ agent: 'codex', model: null, reasoningEffort: null });
  const avatar = { family: 'fold', hue: 215 };
  expect(presetInput({ ...form, agent: 'codex' }, preset({ avatar }))).toMatchObject({ model: 'm', reasoningEffort: 'high', avatar });
  // A backend that does not store avatars lists none and refuses the key.
  const { avatar: _avatar, ...withoutAvatar } = preset();
  expect('avatar' in presetInput(form, withoutAvatar)).toBe(false);
});

test('names are required, bounded and unique without case', () => {
  const list = [preset()];
  expect(presetNameError('  ', list, undefined)).toBe('agentPresets.nameRequired');
  expect(presetNameError('x'.repeat(81), list, undefined)).toBe('agentPresets.nameTooLong');
  expect(presetNameError(' designer ', list, undefined)).toBe('agentPresets.nameTaken');
  expect(presetNameError('Designer', list, 'p1')).toBeNull();
});

test('warnings follow the agent list and the Agent Calling scope', () => {
  const providers: Pick<ProviderDescriptor, 'id' | 'available'>[] = [{ id: 'codex', available: true }, { id: 'claude-code', available: false }];
  const calling: Pick<AgentCallingSettings, 'scope'> = { scope: { agents: ['codex'], models: { codex: ['gpt-5'] } } };
  expect(agentPresetWarning({ agent: null, model: null }, providers, calling)).toBeNull();
  expect(agentPresetWarning({ agent: 'claude-code', model: null }, providers, calling)).toBe('agentPresets.agentUnavailable');
  expect(agentPresetWarning({ agent: 'codex', model: 'gpt-4' }, providers, calling)).toBe('agentPresets.modelOutOfScope');
  expect(agentPresetWarning({ agent: 'codex', model: 'gpt-4' }, providers, null)).toBeNull();
  expect(agentPresetWarning({ agent: 'codex', model: 'gpt-5' }, providers, calling)).toBeNull();
});

test('the avatar tint is the stored one, else stable per id', () => {
  expect(presetAvatarTint(preset({ avatar: { hue: 215, saturation: 60 } }))).toEqual({ hue: 215, saturation: 60 });
  const generated = presetAvatarTint(preset({ id: 'abc' }));
  expect(presetAvatarTint(preset({ id: 'abc', avatar: { family: 'fold' } }))).toEqual(generated);
  expect(generated.saturation).toBeGreaterThanOrEqual(48);
});
