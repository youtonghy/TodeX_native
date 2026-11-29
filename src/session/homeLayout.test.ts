import type { KeyValueStore } from '../platform/storage';
import { DEFAULT_HOME_LAYOUT, HomeLayout, homeColumns, nextSpan, normalizeHomeLayout, type HomeWidgetId } from './homeLayout';

function memory(initial: Record<string, unknown> = {}): KeyValueStore & { data: Record<string, unknown> } {
  const data = { ...initial };
  return { data, getJson: async (key) => data[key] ?? null, setJson: async (key, value) => { data[key] = value; }, remove: async (key) => { delete data[key]; } };
}

const ids = (layout: readonly { id: HomeWidgetId; hidden?: boolean }[]) => layout.filter((item) => !item.hidden).map((item) => item.id);

test('the default layout puts the conversations first and plan limits at the bottom', () => {
  expect(ids(DEFAULT_HOME_LAYOUT)).toEqual(['running', 'waiting', 'done', 'running-count', 'waiting-count', 'today-count', 'today-tokens', 'hourly', 'shares', 'limits']);
});

test('a saved layout keeps its order, drops unknown cards, clamps widths and adds missing cards at the end', () => {
  const layout = normalizeHomeLayout([
    { id: 'limits', span: 1 },
    { id: 'gone', span: 2 },
    { id: 'today-tokens', span: 9, hidden: true },
    { id: 'limits', span: 4 },
    { id: 'done', span: 2, compact: true },
    { id: 'hourly', span: 4, compact: true },
    { id: 'usage', span: 4 }, // the week and month card, gone
  ]);
  expect(layout.slice(0, 4)).toEqual([
    { id: 'limits', span: 2 },
    { id: 'today-tokens', span: 4, hidden: true },
    { id: 'done', span: 2, compact: true },
    { id: 'hourly', span: 4 },
  ]);
  expect(layout).toHaveLength(DEFAULT_HOME_LAYOUT.length);
  expect(layout[4]?.id).toBe('running');
  expect(normalizeHomeLayout('nonsense')).toEqual(DEFAULT_HOME_LAYOUT);
});

test('the size button cycles through the widths the grid can show', () => {
  expect(homeColumns(390)).toBe(2);
  expect(homeColumns(800)).toBe(4);
  // A count: half and whole row on a phone; one, two or four columns when wide.
  expect(nextSpan({ id: 'today-count', span: 1 }, 2)).toBe(2);
  expect(nextSpan({ id: 'today-count', span: 4 }, 2)).toBe(1);
  expect(nextSpan({ id: 'today-count', span: 2 }, 4)).toBe(4);
  expect(nextSpan({ id: 'today-count', span: 4 }, 4)).toBe(1);
  // Lists always fill a phone's row.
  expect(nextSpan({ id: 'running', span: 2 }, 2)).toBeNull();
  expect(nextSpan({ id: 'running', span: 4 }, 4)).toBe(2);
});

test('cards move among the shown ones, hide, come back at the end and reset', async () => {
  const kv = memory();
  const home = new HomeLayout(kv);
  home.hide('waiting');
  home.move('done', -1);
  expect(ids(home.layout.get()).slice(0, 2)).toEqual(['done', 'running']);
  home.move('done', -1);
  expect(ids(home.layout.get())[0]).toBe('done');
  home.setCompact('running', true);
  home.setSpan('running', 1);
  expect(home.layout.get().find((item) => item.id === 'running')).toEqual({ id: 'running', span: 2, compact: true });
  home.show('waiting');
  expect(ids(home.layout.get()).at(-1)).toBe('waiting');
  expect(kv.data['home.layout.v2']).toEqual(home.layout.get());
  home.setCompact('running', false);
  expect(home.layout.get().find((item) => item.id === 'running')).toEqual({ id: 'running', span: 2 });
  home.reset();
  expect(home.layout.get()).toEqual(DEFAULT_HOME_LAYOUT);
  expect(kv.data['home.layout.v2']).toBeUndefined();
});

test('hydrate loads the saved layout, drops the old one and never overrides a change made first', async () => {
  const saved = [{ id: 'hourly', span: 2 }];
  const loaded = new HomeLayout(memory({ 'home.layout.v2': saved }));
  await loaded.hydrate();
  expect(loaded.layout.get()[0]).toEqual({ id: 'hourly', span: 2 });

  const kv = memory({ 'home.layout.v2': saved, 'home.layout.v1': [{ id: 'running-count', span: 1 }] });
  const early = new HomeLayout(kv);
  early.hide('limits');
  await early.hydrate();
  expect(early.layout.get()[0]?.id).toBe('running');
  expect(kv.data['home.layout.v1']).toBeUndefined();
});
