import { SidebarPreference, SidebarTreePreference } from './sidebar';

function memoryKv(initial: Record<string, unknown> = {}) {
  const saved = new Map<string, unknown>(Object.entries(initial));
  return { saved, kv: { getJson: async (key: string) => saved.get(key) ?? null, setJson: async (key: string, value: unknown) => { saved.set(key, value); }, remove: async () => {} } };
}

test('the collapsed sidebar survives a restart', async () => {
  const { kv } = memoryKv();
  const first = new SidebarPreference(kv);
  expect(first.collapsed.get()).toBe(false);
  first.toggle();
  const second = new SidebarPreference(kv);
  await second.hydrate();
  expect(second.collapsed.get()).toBe(true);
});

test('a toggle before the stored value arrives is kept, and junk reads as expanded', async () => {
  const { kv } = memoryKv({ 'layout.sidebarCollapsed.v1': true });
  const early = new SidebarPreference(kv);
  const hydrating = early.hydrate();
  early.setCollapsed(false);
  await hydrating;
  expect(early.collapsed.get()).toBe(false);

  const junk = new SidebarPreference(memoryKv({ 'layout.sidebarCollapsed.v1': 'yes' }).kv);
  await junk.hydrate();
  expect(junk.collapsed.get()).toBe(false);
});

test('the tree folds and view survive a restart, and picking a conversation reveals it', async () => {
  const { kv } = memoryKv();
  const first = new SidebarTreePreference(kv);
  first.toggleFolded('b1:g1');
  first.toggleWorkspace('b1:ws');
  first.toggleTagView();
  const second = new SidebarTreePreference(kv);
  await second.hydrate();
  expect(second.state.get()).toEqual({ folded: ['b1:g1'], foldedWorkspaces: ['b1:ws'], tagView: true });
  second.reveal('b1:ws', ['b1:g1']);
  expect(second.state.get()).toEqual({ folded: [], foldedWorkspaces: [], tagView: true });

  const junk = new SidebarTreePreference(memoryKv({ 'layout.sidebarTree.v1': { folded: 'x', tagView: 'yes' } }).kv);
  await junk.hydrate();
  expect(junk.state.get()).toEqual({ folded: [], foldedWorkspaces: [], tagView: false });
});
