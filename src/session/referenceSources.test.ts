import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { HistoryDecryptor } from '@todex/protocol/historyEncryption';
import type { AgentPreset, ConversationEvent, ConversationManifest, ConversationReplay } from '@todex/protocol/v2';
import type { ConversationItem } from './conversations';
import { capabilityScope, conversationFileName, exportConversationMarkdown, referencableConversation, ReferenceSources, type ReferenceApi } from './referenceSources';

const flush = async () => {
  for (let index = 0; index < 5; index += 1) await Promise.resolve();
};

function sources(overrides: Partial<ReferenceApi> = {}) {
  const api: ReferenceApi = {
    listSkillCatalog: jest.fn(async (provider) => ({ provider, skills: [] })),
    listMcpCatalog: jest.fn(async (provider) => ({ provider, servers: [] })),
    listSshHosts: jest.fn(async () => ({ hosts: [{ alias: 'prod', source: 'managed' as const, agentAccess: true }], ftpSites: [] })),
    listComputerApps: jest.fn(async () => ({ apps: [{ id: 'com.app', name: 'App', running: true }] })),
    listAgentPresets: jest.fn(async () => ({ presets: [] })),
    ...overrides,
  };
  return { api, refs: new ReferenceSources({ link: () => ({ api: () => api }) }) };
}

test('agent presets are read on every @agent: open, except from a backend without them', async () => {
  const preset: AgentPreset = { id: 'p1', name: 'Reviewer', description: '', systemPrompt: '', agent: null, model: null, reasoningEffort: null, revision: 1, updatedAt: 0 };
  let status: number | null = 500;
  const { api, refs } = sources({
    listAgentPresets: jest.fn(async () => {
      if (status !== null) {
        const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'no', '');
        error.httpStatus = status;
        throw error;
      }
      return { presets: [preset] };
    }),
  });
  refs.ensureAgentPresets('b1');
  await flush();
  expect(refs.agentPresets.get().b1).toEqual({ presets: [], empty: 'failed' });
  status = null;
  refs.ensureAgentPresets('b1');
  await flush();
  expect(refs.agentPresets.get().b1?.presets).toHaveLength(1);
  status = 404;
  refs.ensureAgentPresets('b1');
  await flush();
  expect(refs.agentPresets.get().b1?.empty).toBe('unsupported');
  refs.ensureAgentPresets('b1');
  expect(api.listAgentPresets).toHaveBeenCalledTimes(3);
});

test('catalogs load once per workspace and provider; a failed one is read again', async () => {
  let fail = true;
  const { api, refs } = sources({
    listMcpCatalog: jest.fn(async (provider) => {
      if (fail) throw new Error('down');
      return { provider, servers: [] };
    }),
  });
  refs.ensureCapabilities('b1', '/repo', ['codex', 'pi']);
  expect(refs.capabilities.get()[capabilityScope('b1', '/repo')]?.codex?.status).toBe('loading');
  await flush();
  expect(refs.capabilities.get()[capabilityScope('b1', '/repo')]?.codex).toEqual({ status: 'error', error: 'down' });
  fail = false;
  refs.ensureCapabilities('b1', '/repo', ['codex', 'pi']);
  await flush();
  expect(refs.capabilities.get()[capabilityScope('b1', '/repo')]?.codex?.status).toBe('ready');
  refs.ensureCapabilities('b1', '/repo', ['codex']);
  expect(api.listSkillCatalog).toHaveBeenCalledTimes(4);
  // Nothing to read without a workspace.
  refs.ensureCapabilities('b1', '', ['codex']);
  expect(api.listSkillCatalog).toHaveBeenCalledTimes(4);
});

test('SSH hosts are read once per backend, again only after a failure', async () => {
  let fail = true;
  const listSshHosts = jest.fn(async () => {
    if (fail) throw new Error('down');
    return { hosts: [], ftpSites: [] };
  });
  const { refs } = sources({ listSshHosts });
  refs.ensureSshHosts('b1');
  await flush();
  expect(refs.sshHosts.get().b1).toEqual([]);
  fail = false;
  refs.ensureSshHosts('b1');
  await flush();
  refs.ensureSshHosts('b1');
  expect(listSshHosts).toHaveBeenCalledTimes(2);
});

test('apps say why there are none, and Computer Use turned off is asked again', async () => {
  const off = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'off', '');
  off.httpStatus = 409;
  const old = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'missing', '');
  old.httpStatus = 404;
  const listComputerApps = jest.fn<ReturnType<ReferenceApi['listComputerApps']>, []>()
    .mockRejectedValueOnce(off)
    .mockResolvedValueOnce({ apps: [] });
  const { refs } = sources({ listComputerApps });
  refs.ensureApps('b1');
  await flush();
  expect(refs.apps.get().b1).toEqual({ apps: [], empty: 'off' });
  refs.ensureApps('b1');
  await flush();
  expect(refs.apps.get().b1).toEqual({ apps: [] });
  refs.ensureApps('b1');
  expect(listComputerApps).toHaveBeenCalledTimes(2);

  const second = sources({ listComputerApps: jest.fn(async () => { throw old; }) });
  second.refs.ensureApps('b2');
  await flush();
  expect(second.refs.apps.get().b2).toEqual({ apps: [], empty: 'unsupported' });
});

const manifest = (extra: Partial<ConversationManifest> = {}): ConversationManifest => ({
  schemaVersion: 3, id: 'c2', provider: 'codex', ownerId: 'o', workspace: '/w', workspaceId: 'w1',
  status: 'idle', lastSequence: 2, createdAt: '2026-10-01T00:00:00Z', updatedAt: '2026-10-01T00:00:00Z', ...extra,
});

const item = (extra: Partial<ConversationItem> = {}): ConversationItem => ({
  backendId: 'b1', id: 'c2', workspaceId: 'w1', title: 'Fix login', provider: 'codex', status: 'idle', lastSequence: 2,
  createdAt: 1, updatedAt: 2, legacyPlaintext: false, ephemeral: false, manifest: manifest(), ...extra,
});

test('only readable, non-private, top-level conversations can be referenced', () => {
  expect(referencableConversation(item())).toBe(true);
  expect(referencableConversation(item({ title: null }))).toBe(false);
  expect(referencableConversation(item({ ephemeral: true }))).toBe(false);
  expect(referencableConversation(item({ manifest: manifest({ parentConversationId: 'c1' }) }))).toBe(false);
  expect(conversationFileName('a/b: c')).toBe('a b c.md');
  expect(conversationFileName('  ')).toBe('conversation.md');
});

test('a referenced conversation is decrypted and exported as Markdown', async () => {
  const event = (sequence: number, type: string, payload: Record<string, unknown>): ConversationEvent => ({
    schemaVersion: 2, eventId: `e${sequence}`, conversationId: 'c2', sequence, time: '2026-10-01T00:00:00Z', type, payload,
  });
  const events = [
    event(1, 'message.created', { text: 'make login work', turnId: 't', role: 'user' }),
    event(2, 'message.delta', { text: 'Done.', turnId: 't' }),
    event(3, 'turn.completed', { turnId: 't' }),
  ];
  const page: ConversationReplay = { conversationId: 'c2', fromSequence: 0, nextSequence: 0, hasMore: false, events };
  const api = { replayEventsBefore: jest.fn(async () => page) };
  const decrypted: string[] = [];
  // Plaintext journal: decryption passes the page through.
  const decryptor: Pick<HistoryDecryptor, 'decryptPage'> = {
    decryptPage: async (replay, _detail, id) => {
      decrypted.push(id ?? '');
      return replay;
    },
  };
  const markdown = await exportConversationMarkdown(api, decryptor, item());
  expect(api.replayEventsBefore).toHaveBeenCalledWith('c2', Number.MAX_SAFE_INTEGER, 1000, 'full');
  expect(decrypted).toEqual(['c2']);
  expect(markdown).toContain('Fix login');
  expect(markdown).toContain('make login work');
  await expect(exportConversationMarkdown(api, decryptor, item({ ephemeral: true }))).rejects.toThrow();
});
