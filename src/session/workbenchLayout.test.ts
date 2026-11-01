import { CHAT_MIN_WIDTH, WORKBENCH_MIN_WIDTH, WorkbenchLayout, fitWorkbenchWidth } from './workbenchLayout';

function memoryKv(initial: Record<string, unknown> = {}) {
  const saved = new Map<string, unknown>(Object.entries(initial));
  return { saved, kv: { getJson: async (key: string) => saved.get(key) ?? null, setJson: async (key: string, value: unknown) => { saved.set(key, value); }, remove: async () => {} } };
}

test('the workbench keeps the chat its minimum width and collapses when both do not fit', () => {
  expect(fitWorkbenchWidth(360, 1000)).toBe(360);
  expect(fitWorkbenchWidth(900, 1000)).toBe(1000 - CHAT_MIN_WIDTH);
  expect(fitWorkbenchWidth(100, 1000)).toBe(WORKBENCH_MIN_WIDTH);
  expect(fitWorkbenchWidth(360, CHAT_MIN_WIDTH + WORKBENCH_MIN_WIDTH - 1)).toBe(0);
});

test('width and collapsed state survive a restart; a change before hydration wins', async () => {
  const { kv } = memoryKv();
  const first = new WorkbenchLayout(kv);
  first.setWidth(420.4);
  first.toggle();
  const second = new WorkbenchLayout(kv);
  await second.hydrate();
  expect(second.state.get()).toEqual({ collapsed: true, width: 420 });

  const early = new WorkbenchLayout(kv);
  const hydrating = early.hydrate();
  early.setCollapsed(false);
  await hydrating;
  expect(early.state.get().collapsed).toBe(false);
});

test('junk stored values keep the defaults', async () => {
  const layout = new WorkbenchLayout(memoryKv({ 'layout.workbench.v1': { collapsed: 'no', width: 'wide' } }).kv);
  await layout.hydrate();
  expect(layout.state.get()).toEqual({ collapsed: false, width: 360 });
});
