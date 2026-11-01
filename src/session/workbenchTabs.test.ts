import { WorkbenchTabs, createRunWatch, systemTabsFor, takeNewRuns, workbenchScope } from './workbenchTabs';

function memoryKv(initial: Record<string, unknown> = {}) {
  const saved = new Map<string, unknown>(Object.entries(initial));
  return { saved, kv: { getJson: async (key: string) => saved.get(key) ?? null, setJson: async (key: string, value: unknown) => { saved.set(key, value); }, remove: async () => {} } };
}

const scope = workbenchScope('b1', 'c1');

function ids() {
  let next = 0;
  return () => String((next += 1));
}

test('tabs are added, selected and closed per conversation, and restored', async () => {
  const { kv, saved } = memoryKv();
  const tabs = new WorkbenchTabs(kv, ids());
  const terminal = tabs.add(scope, 'terminal');
  const files = tabs.add(scope, 'files');
  expect(tabs.get(scope)).toEqual({ items: [terminal, files], activeId: files.id });
  expect(tabs.get(workbenchScope('b1', 'c2')).items).toEqual([]);

  tabs.close(scope, files.id);
  expect(tabs.get(scope)).toEqual({ items: [terminal], activeId: terminal.id });

  // A system tab is selected for this visit only.
  tabs.select(scope, 'subagents');
  expect(tabs.get(scope).activeId).toBe('subagents');
  expect(saved.get(`workbench.tabs.v1:${scope}`)).toEqual({ items: [terminal], activeId: '' });

  const restored = new WorkbenchTabs(kv);
  await restored.hydrate(scope);
  expect(restored.get(scope)).toEqual({ items: [terminal], activeId: '' });
});

test('stored tabs drop unknown types and duplicates; changes before hydration win', async () => {
  const { kv } = memoryKv({
    [`workbench.tabs.v1:${scope}`]: { items: [{ id: 'a', type: 'terminal' }, { id: 'a', type: 'files' }, { id: 'b', type: 'browser' }], activeId: 'a' },
  });
  const tabs = new WorkbenchTabs(kv, ids());
  await tabs.hydrate(scope);
  expect(tabs.get(scope)).toEqual({ items: [{ id: 'a', type: 'terminal' }], activeId: 'a' });

  const early = new WorkbenchTabs(kv, ids());
  const hydrating = early.hydrate(scope);
  early.add(scope, 'git-diff');
  await hydrating;
  expect(early.get(scope).items.map((item) => item.type)).toEqual(['git-diff']);
});

test('system tabs follow the runtime runs', () => {
  expect(systemTabsFor(null)).toEqual([]);
  expect(systemTabsFor({ subagents: [], agentCalls: [], sshExecs: [] })).toEqual([]);
  const run = { id: 'r', conversationId: 'c1', title: '', task: '', status: 'running' as const };
  expect(systemTabsFor({ subagents: [run], agentCalls: [], sshExecs: [] })).toEqual(['subagents']);
});

test('only runs that arrive while the conversation is viewed are new', () => {
  const watch = createRunWatch();
  // The first runtime (history) only seeds the known runs.
  expect(takeNewRuns(watch, 'c1', [{ id: 'old' }], 10)).toEqual([]);
  expect(takeNewRuns(watch, 'c1', [{ id: 'old' }, { id: 'new' }], 11)).toEqual([{ id: 'new' }]);
  expect(takeNewRuns(watch, 'c1', [{ id: 'old' }, { id: 'new' }], 12)).toEqual([]);
  // Older history paged in (no newer sequence) is not new.
  expect(takeNewRuns(watch, 'c1', [{ id: 'paged' }, { id: 'old' }, { id: 'new' }], 12)).toEqual([]);
  // Switching conversations seeds again.
  expect(takeNewRuns(watch, 'c2', [{ id: 'x' }], 3)).toEqual([]);
});
