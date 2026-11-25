import { configSyncHash, type ConfigSyncBackend, type ConfigSyncEntry, type ConfigSyncItem, type ConfigSyncResult, type ConfigSyncSnapshot } from '@todex/protocol/configSync';
import { UNPAIRED_TRANSPORT } from './backends';
import { CONFIG_SYNC_STORAGE_KEY, ConfigSync, agentConfigSource, type ConfigSyncDeps, type ConfigSyncIneligible, type ConfigSyncPreset } from './configSync';

const flush = async () => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
};

function item(key: string, value: unknown, category: ConfigSyncItem['category'] = 'mcp'): ConfigSyncItem {
  return { key, category, kind: category === 'accounts' ? 'agentProvider' : 'mcpServer', group: 'codex', label: key, hash: configSyncHash(value), payload: { config: value }, warnings: [] };
}

const snapshot = (items: ConfigSyncItem[]): ConfigSyncSnapshot => ({ categories: ['accounts', 'mcp'], items, errors: [] });

type Deferred = { backendId: string; resolve: (snapshot: ConfigSyncSnapshot) => void; reject: (error: Error) => void };

/**
 * Two (or more) backends whose reads wait until a test answers them, and an
 * in-memory key-value store for the baselines.
 */
function harness({ ids = ['a', 'b'], preset, blocked = {} }: { ids?: string[]; preset?: ConfigSyncPreset; blocked?: Record<string, ConfigSyncIneligible> } = {}) {
  const reads: Deferred[] = [];
  const writes: { backendId: string; keys: string[] }[] = [];
  const stored = new Map<string, unknown>();
  let writeResult: (entries: readonly ConfigSyncEntry[]) => Promise<ConfigSyncResult[]> = async (entries) => entries.map((entry) => ({ key: entry.key, ok: true }));
  const backendOf = (backend: ConfigSyncBackend) => backend.workspace;
  const state = { blocked: { ...blocked }, ids: [...ids] };
  const deps: ConfigSyncDeps = {
    backendIds: () => state.ids,
    ineligible: (id) => state.blocked[id] ?? null,
    backend: (id) => ({ api: {} as ConfigSyncBackend['api'], workspace: id }),
    storage: {
      getJson: async (key) => stored.get(key) ?? null,
      setJson: async (key, value) => { stored.set(key, value); },
    },
    collect: (backend) => new Promise((resolve, reject) => { reads.push({ backendId: backendOf(backend), resolve, reject }); }),
    apply: async (backend, entries, onProgress) => {
      writes.push({ backendId: backendOf(backend), keys: entries.map((entry) => entry.key) });
      onProgress?.(entries.length, entries.length);
      return writeResult(entries);
    },
  };
  const sync = new ConfigSync(deps, preset);
  const answer = (backendId: string, value: ConfigSyncSnapshot) => {
    const at = reads.findIndex((read) => read.backendId === backendId);
    if (at < 0) throw new Error(`no read pending for ${backendId}`);
    reads.splice(at, 1)[0]?.resolve(value);
  };
  return {
    sync, reads, writes, stored, state,
    answer,
    setWriteResult: (next: typeof writeResult) => { writeResult = next; },
  };
}

test('both sides read once started, and rows tick new and updated items in the preset categories', async () => {
  const h = harness({ preset: { sourceId: 'a', targetId: 'b', categories: ['mcp'] } });
  await h.sync.start();
  expect(h.reads.map((read) => read.backendId).sort()).toEqual(['a', 'b']);
  h.answer('a', snapshot([item('mcp:codex:new', 1), item('mcp:codex:changed', 2), item('mcp:codex:same', 3), item('accounts:codex:p', 4, 'accounts')]));
  h.answer('b', snapshot([item('mcp:codex:changed', 9), item('mcp:codex:same', 3), item('mcp:codex:only', 5)]));
  await flush();
  const state = h.sync.state.get();
  expect(state.ready).toBe(true);
  expect(state.rows.map((row) => [row.key, row.status])).toEqual([
    ['mcp:codex:new', 'new'],
    ['mcp:codex:changed', 'update'],
    ['mcp:codex:same', 'same'],
    ['accounts:codex:p', 'new'],
    ['mcp:codex:only', 'targetOnly'],
  ]);
  // Accounts are outside the preset: listed, not ticked.
  expect([...state.selected].sort()).toEqual(['mcp:codex:changed', 'mcp:codex:new']);
});

test('a backend that is not connected is not read until it is', async () => {
  const h = harness({ blocked: { b: 'disconnected' } });
  await h.sync.start();
  expect(h.reads.map((read) => read.backendId)).toEqual(['a']);
  expect(h.sync.state.get().targetBlocked).toBe('disconnected');
  h.state.blocked.b = null;
  h.sync.poke();
  expect(h.reads.map((read) => read.backendId)).toEqual(['a', 'b']);
});

test('a read for a backend no longer picked is dropped', async () => {
  const h = harness({ ids: ['a', 'b', 'c'] });
  await h.sync.start();
  h.sync.setTargetId('c');
  h.answer('b', snapshot([item('mcp:codex:x', 1)]));
  await flush();
  const { target } = h.sync.state.get();
  expect(target.backendId).toBe('c');
  expect(target.snapshot).toBeNull();
  expect(target.loading).toBe(true);
});

test('swapping keeps both reads, and picking the other side\'s backend swaps', async () => {
  const h = harness();
  await h.sync.start();
  h.answer('a', snapshot([item('mcp:codex:x', 1)]));
  h.answer('b', snapshot([]));
  await flush();
  h.sync.setSourceId('b');
  const state = h.sync.state.get();
  expect([state.source.backendId, state.target.backendId]).toEqual(['b', 'a']);
  expect(h.reads).toHaveLength(0);
  expect(state.ready).toBe(true);
  expect(state.rows.map((row) => row.status)).toEqual(['targetOnly']);
});

test('ticks hold for the rows they were made on and reset when the rows change', async () => {
  const h = harness();
  await h.sync.start();
  h.answer('a', snapshot([item('mcp:codex:x', 1), item('mcp:codex:same', 2)]));
  h.answer('b', snapshot([item('mcp:codex:same', 2)]));
  await flush();
  h.sync.toggleEntries(['mcp:codex:x', 'mcp:codex:same'], false);
  expect(h.sync.state.get().selected.size).toBe(0);
  // An unchanged item cannot be ticked.
  h.sync.toggleEntries(['mcp:codex:same'], true);
  expect(h.sync.state.get().selected.size).toBe(0);
  h.sync.refresh();
  h.answer('a', snapshot([item('mcp:codex:x', 1), item('mcp:codex:same', 2)]));
  h.answer('b', snapshot([item('mcp:codex:same', 2)]));
  await flush();
  expect([...h.sync.state.get().selected]).toEqual(['mcp:codex:x']);
});

test('applying writes the ticked entries, re-reads the target and keeps a hash baseline', async () => {
  const h = harness();
  await h.sync.start();
  h.answer('a', snapshot([item('mcp:codex:x', 1)]));
  h.answer('b', snapshot([]));
  await flush();
  const applying = h.sync.apply();
  expect(h.sync.state.get().applying).toBe(true);
  await flush();
  expect(h.writes).toEqual([{ backendId: 'b', keys: ['mcp:codex:x'] }]);
  h.answer('b', snapshot([item('mcp:codex:x', 1)]));
  await applying;
  const state = h.sync.state.get();
  expect(state.applying).toBe(false);
  expect(state.applied).toBe(true);
  expect(state.results.get('mcp:codex:x')).toEqual({ key: 'mcp:codex:x', ok: true });
  expect(state.rows.map((row) => row.status)).toEqual(['same']);
  const hash = configSyncHash(1);
  expect(h.stored.get(CONFIG_SYNC_STORAGE_KEY)).toEqual({ 'a->b': { 'mcp:codex:x': { source: hash, target: hash } } });

  // An edit on the target since that sync reads as changed there, unticked.
  h.sync.refresh();
  h.answer('a', snapshot([item('mcp:codex:x', 1)]));
  h.answer('b', snapshot([item('mcp:codex:x', 7)]));
  await flush();
  expect(h.sync.state.get().rows.map((row) => row.status)).toEqual(['targetChanged']);
  expect(h.sync.state.get().selected.size).toBe(0);
});

test('a write that throws marks every unreported entry as failed', async () => {
  const h = harness();
  await h.sync.start();
  h.answer('a', snapshot([item('mcp:codex:x', 1), item('mcp:codex:y', 2)]));
  h.answer('b', snapshot([]));
  await flush();
  h.setWriteResult(async () => { throw new Error('link closed'); });
  await h.sync.apply();
  const { results, applying, applied } = h.sync.state.get();
  expect(applying).toBe(false);
  expect(applied).toBe(true);
  expect([...results.values()]).toEqual([
    { key: 'mcp:codex:x', ok: false, error: 'link closed' },
    { key: 'mcp:codex:y', ok: false, error: 'link closed' },
  ]);
  expect(h.stored.has(CONFIG_SYNC_STORAGE_KEY)).toBe(false);
});

test('a removed backend leaves the view', async () => {
  const h = harness({ ids: ['a', 'b', 'c'] });
  await h.sync.start();
  h.state.ids = ['a', 'c'];
  h.sync.poke();
  expect(h.sync.state.get().target.backendId).toBe('c');
});

test('agent config comes from another backend, a connected one first', () => {
  const profile = (id: string) => ({ id, name: id, serverUrl: `http://${id}`, tenantId: '', createdAt: 0, updatedAt: 0, ...UNPAIRED_TRANSPORT, deviceSecret: 's' });
  const all = [profile('a'), profile('b'), profile('c')];
  expect(agentConfigSource(all, 'a', (id) => id === 'c')?.id).toBe('c');
  expect(agentConfigSource(all, 'a', () => false)?.id).toBe('b');
  expect(agentConfigSource([profile('a')], 'a', () => true)).toBeUndefined();
});
