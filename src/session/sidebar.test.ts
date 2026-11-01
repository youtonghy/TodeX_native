import { SidebarPreference } from './sidebar';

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
