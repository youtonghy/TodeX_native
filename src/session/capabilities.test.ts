import type { McpCatalog, McpServerCatalogDescriptor, McpServerConfig, ProviderKind, SkillCatalog, SkillCatalogDescriptor } from '@todex/protocol/v2';
import {
  BackendCapabilities,
  isCommonSource,
  mcpCreateTarget,
  mcpEntries,
  mcpStatus,
  parseMcpConfig,
  skillContentValid,
  skillCreateTarget,
  skillEntries,
  skillStatus,
  type CapabilitiesState,
  type CapabilityApi,
} from './capabilities';

const skill = (patch: Partial<SkillCatalogDescriptor>): SkillCatalogDescriptor => ({
  resourceId: 'r', name: 'skill', description: '', scope: 'user', source: 'provider-user', active: true, valid: true, ...patch,
});
const server = (patch: Partial<McpServerCatalogDescriptor>): McpServerCatalogDescriptor => ({
  resourceId: 'm', name: 'server', provider: 'codex', scope: 'user', source: 'provider-user', transport: 'stdio', enabled: true, active: true, ...patch,
});

const catalogs: CapabilitiesState['catalogs'] = {
  codex: {
    status: 'ready',
    skills: {
      provider: 'codex',
      editable: true,
      creatableSources: ['provider-user', 'shared-user'],
      skills: [
        skill({ resourceId: 'codex-a', name: 'lint', source: 'shared-user' }),
        skill({ resourceId: 'codex-b', name: 'own', source: 'provider-user' }),
      ],
    },
    mcp: {
      provider: 'codex',
      editable: true,
      creatableScopes: ['user'],
      servers: [server({ resourceId: 'codex-m', name: 'files', source: 'common-mcp' }), server({ resourceId: 'codex-n', name: 'mine' })],
    },
  },
  'claude-code': {
    status: 'ready',
    skills: {
      provider: 'claude-code',
      editable: false,
      skills: [skill({ resourceId: 'claude-a', name: 'lint', source: 'shared-user' }), skill({ resourceId: 'claude-b', name: 'docs', source: 'shared-project' })],
    },
    mcp: {
      provider: 'claude-code',
      editable: false,
      servers: [server({ resourceId: 'claude-m', name: 'files', provider: 'claude-code', source: 'common-mcp' })],
    },
  },
};
const available: ProviderKind[] = ['codex', 'claude-code'];

test('the shared view keeps shared sources once each, across agents', () => {
  expect(isCommonSource('shared-user')).toBe(true);
  expect(isCommonSource('Common')).toBe(true);
  expect(isCommonSource('provider-user')).toBe(false);
  const shared = skillEntries('common', catalogs, available);
  expect(shared.map((entry) => [entry.skill.name, entry.provider])).toEqual([['lint', 'codex'], ['docs', 'claude-code']]);
  expect(mcpEntries('common', catalogs, available).map((entry) => entry.server.resourceId)).toEqual(['codex-m']);
  // An agent's own page lists everything it reads, shared and its own.
  expect(skillEntries('codex', catalogs, available).map((entry) => entry.skill.name)).toEqual(['lint', 'own']);
  expect(mcpEntries('codex', catalogs, available)).toHaveLength(2);
  // Agents the backend does not offer now are left out of the shared view.
  expect(skillEntries('common', catalogs, ['claude-code']).map((entry) => entry.provider)).toEqual(['claude-code', 'claude-code']);
});

test('writes follow what the backend allows', () => {
  expect(skillEntries('codex', catalogs, available).every((entry) => entry.editable)).toBe(true);
  expect(skillEntries('claude-code', catalogs, available).some((entry) => entry.editable)).toBe(false);
  expect(skillCreateTarget('codex', catalogs, available)).toEqual({ provider: 'codex', sources: ['provider-user', 'shared-user'] });
  // The shared view creates in shared folders only, through an agent that can write them.
  expect(skillCreateTarget('common', catalogs, available)).toEqual({ provider: 'codex', sources: ['shared-user'] });
  expect(skillCreateTarget('claude-code', catalogs, available)).toBeNull();
  expect(mcpCreateTarget('codex', catalogs)).toEqual({ provider: 'codex', scopes: ['user'] });
  expect(mcpCreateTarget('claude-code', catalogs)).toBeNull();
  // MCP entries are never created from the shared view.
  expect(mcpCreateTarget('common', catalogs)).toBeNull();
});

test('statuses and editor checks', () => {
  expect(skillStatus(skill({}))).toBe('cap.statusActive');
  expect(skillStatus(skill({ active: false, shadowedBy: 'x' }))).toBe('cap.statusShadowed');
  expect(skillStatus(skill({ active: false }))).toBe('cap.statusInactive');
  expect(skillStatus(skill({ valid: false }))).toBe('cap.statusInvalid');
  expect(mcpStatus(server({}))).toBe('cap.statusActive');
  expect(mcpStatus(server({ active: false }))).toBe('cap.statusAvailable');
  expect(mcpStatus(server({ enabled: false, active: false }))).toBe('cap.statusDisabled');
  expect(skillContentValid('\n---\nname: x\n---')).toBe(true);
  expect(skillContentValid('# x')).toBe(false);
  expect(parseMcpConfig('{"command":"npx"}')).toEqual({ command: 'npx' });
  expect(parseMcpConfig('[]')).toBeNull();
  expect(parseMcpConfig('{')).toBeNull();
});

function fakeApi() {
  const reads: string[] = [];
  const skills = (provider: ProviderKind): SkillCatalog => ({ provider, skills: [], editable: true });
  const mcp = (provider: ProviderKind): McpCatalog => ({ provider, servers: [] });
  const config: McpServerConfig = { descriptor: server({ resourceId: 'new' }), path: '/home/.codex/config.toml', format: 'toml', config: { command: 'npx' } };
  const api: CapabilityApi = {
    listSkillCatalog: jest.fn(async (provider: ProviderKind, workspace: string) => { reads.push(`${provider}@${workspace}`); return skills(provider); }),
    listMcpCatalog: jest.fn(async (provider: ProviderKind) => mcp(provider)),
    getSkillResource: jest.fn(async (_provider: ProviderKind, _workspace: string, resourceId: string) => ({ resourceId, content: '---\nname: a\n---' })),
    createSkill: jest.fn(async () => skill({})),
    updateSkill: jest.fn(async () => skill({})),
    deleteSkill: jest.fn(async () => ({ resourceId: 'r', name: 'a', path: '/p' })),
    getMcpServerConfig: jest.fn(async () => config),
    createMcpServer: jest.fn(async () => config),
    updateMcpServer: jest.fn(async () => config),
    deleteMcpServer: jest.fn(async () => ({ resourceId: 'm', name: 'a', path: '/p' })),
  };
  return { api, reads, config };
}

test('catalogs are read once in the scratch root, and a write reloads every catalog read', async () => {
  const { api, reads, config } = fakeApi();
  const caps = new BackendCapabilities(() => api, '/data/scratch');
  caps.ensure(['codex', 'claude-code']);
  caps.ensure(['codex']);
  await Promise.resolve();
  await Promise.resolve();
  expect(reads).toEqual(['codex@/data/scratch', 'claude-code@/data/scratch']);
  await caps.createSkill('codex', { source: 'shared-user', name: 'a', content: '---' });
  expect(reads.slice(2).sort()).toEqual(['claude-code@/data/scratch', 'codex@/data/scratch']);
  await caps.updateSkill('codex', 'r', '---\nnew');
  expect(caps.preview('codex', 'r')).toBe('---\nnew');
  await expect(caps.createMcpServer('codex', { scope: 'user', name: 'x', config: { command: 'npx' } })).resolves.toBe(config);
  expect(caps.config('codex', 'new')).toBe(config);
  expect(api.createMcpServer).toHaveBeenCalledWith('codex', '/data/scratch', { scope: 'user', name: 'x', config: { command: 'npx' } });
});

test('a failed read keeps the error and is read again; no scratch root means no requests', async () => {
  const { api } = fakeApi();
  api.listMcpCatalog = jest.fn(async () => { throw new Error('offline'); });
  const caps = new BackendCapabilities(() => api, '/s');
  await caps.refresh('codex');
  expect(caps.state.get().catalogs.codex).toMatchObject({ status: 'error', error: 'offline' });
  caps.ensure(['codex']);
  expect(api.listSkillCatalog).toHaveBeenCalledTimes(2);

  const none = new BackendCapabilities(() => api, undefined);
  none.ensure(['codex']);
  await expect(none.loadPreview('codex', 'r')).rejects.toThrow();
  expect(api.listSkillCatalog).toHaveBeenCalledTimes(2);
});

test('a skill installed as a symlink is read-only even where the catalog is editable', () => {
  const linked: CapabilitiesState['catalogs'] = {
    codex: {
      status: 'ready',
      skills: {
        provider: 'codex',
        editable: true,
        creatableSources: ['provider-user'],
        skills: [skill({ resourceId: 'own', name: 'own' }), skill({ resourceId: 'plan', name: 'plan-gate', linked: true })],
      },
    },
  };
  const entries = skillEntries('codex', linked, ['codex']);
  expect(entries.map((entry) => [entry.skill.name, entry.editable])).toEqual([['own', true], ['plan-gate', false]]);
});
