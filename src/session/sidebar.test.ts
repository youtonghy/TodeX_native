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

test('workspaces start folded; opened ones, group folds and the view survive a restart; picking a conversation reveals it', async () => {
  const { kv } = memoryKv();
  const first = new SidebarTreePreference(kv);
  expect(first.state.get()).toEqual({ folded: [], expandedWorkspaces: [], tagView: false, layout: 'byBackend', pinnedWorkspaces: [], showOfflineWorkspaces: false });
  first.toggleFolded('b1:g1');
  first.toggleWorkspace('b1:ws');
  first.toggleTagView();
  const second = new SidebarTreePreference(kv);
  await second.hydrate();
  expect(second.state.get()).toEqual({ folded: ['b1:g1'], expandedWorkspaces: ['b1:ws'], tagView: true, layout: 'byBackend', pinnedWorkspaces: [], showOfflineWorkspaces: false });
  second.toggleWorkspace('b1:ws');
  second.reveal('b1:other', ['b1:g1']);
  expect(second.state.get()).toEqual({ folded: [], expandedWorkspaces: ['b1:other'], tagView: true, layout: 'byBackend', pinnedWorkspaces: [], showOfflineWorkspaces: false });

  const junk = new SidebarTreePreference(memoryKv({ 'layout.sidebarTree.v2': { folded: 'x', tagView: 'yes', layout: 'sideways' } }).kv);
  await junk.hydrate();
  expect(junk.state.get()).toEqual({ folded: [], expandedWorkspaces: [], tagView: false, layout: 'byBackend', pinnedWorkspaces: [], showOfflineWorkspaces: false });
});

test('the first layout keeps its group folds and view, but every workspace starts folded', async () => {
  const legacy = new SidebarTreePreference(memoryKv({ 'layout.sidebarTree.v1': { folded: ['b1:g1'], foldedWorkspaces: ['b1:ws'], tagView: true } }).kv);
  await legacy.hydrate();
  expect(legacy.state.get()).toEqual({ folded: ['b1:g1'], expandedWorkspaces: [], tagView: true, layout: 'byBackend', pinnedWorkspaces: [], showOfflineWorkspaces: false });
});

test('the conversation list layout starts by backend and the merged choice survives a restart, folds kept', async () => {
  const { kv } = memoryKv();
  const first = new SidebarTreePreference(kv);
  first.toggleWorkspace('b1:ws');
  first.setLayout('merged');
  const second = new SidebarTreePreference(kv);
  await second.hydrate();
  expect(second.state.get()).toEqual({ folded: [], expandedWorkspaces: ['b1:ws'], tagView: false, layout: 'merged', pinnedWorkspaces: [], showOfflineWorkspaces: false });
});

test('pinned workspaces and the offline toggle survive a restart', async () => {
  const { kv } = memoryKv();
  const first = new SidebarTreePreference(kv);
  await first.hydrate();
  first.togglePinnedWorkspace('b1:ws');
  first.togglePinnedWorkspace('b1:other');
  first.togglePinnedWorkspace('b1:ws');
  first.setShowOfflineWorkspaces(true);
  const second = new SidebarTreePreference(kv);
  await second.hydrate();
  expect(second.state.get()).toMatchObject({ pinnedWorkspaces: ['b1:other'], showOfflineWorkspaces: true });
});
