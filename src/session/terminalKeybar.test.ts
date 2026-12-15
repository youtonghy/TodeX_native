import {
  DEFAULT_TERMINAL_KEYBAR,
  TERMINAL_KEYBAR_MAX_CUSTOM_KEYS,
  TERMINAL_KEYBAR_MAX_LABEL_LEN,
  TERMINAL_KEYBAR_MAX_ROWS,
  TerminalKeybarStore,
  normalizeTerminalKeybar,
  resolveCustomKeyPayload,
} from './terminalKeybar';

function memoryKv(initial: Record<string, unknown> = {}) {
  const saved = new Map<string, unknown>(Object.entries(initial));
  return {
    saved,
    kv: {
      getJson: async (key: string) => saved.get(key) ?? null,
      setJson: async (key: string, value: unknown) => {
        saved.set(key, value);
      },
      remove: async (key: string) => {
        saved.delete(key);
      },
    },
  };
}

function makeStore(initial: Record<string, unknown> = {}) {
  const { saved, kv } = memoryKv(initial);
  return { saved, store: new TerminalKeybarStore(kv) };
}

test('defaults, persistence, and early mutations winning over hydrate', async () => {
  const first = makeStore();
  expect(first.store.state.get()).toEqual(DEFAULT_TERMINAL_KEYBAR);

  first.store.setAutoHide(true);
  first.store.applyPreset('double');
  expect(first.store.state.get().rows.length).toBe(2);
  expect(first.store.state.get().autoHideWhenKeyboardClosed).toBe(true);

  const second = makeStore(Object.fromEntries(first.saved));
  await second.store.hydrate();
  expect(second.store.state.get()).toEqual(first.store.state.get());

  // Mutation before hydrate finishes wins over loaded data.
  const early = makeStore(Object.fromEntries(first.saved));
  const hydrating = early.store.hydrate();
  early.store.applyPreset('vim-tmux');
  await hydrating;
  expect(early.store.state.get().rows[0]).toContain('shift-tab');
});

test('corrupt saved data normalizes safely while preserving explicit empty row', () => {
  expect(normalizeTerminalKeybar(null)).toEqual(DEFAULT_TERMINAL_KEYBAR);
  expect(normalizeTerminalKeybar({ rows: [], customKeys: 'bad' })).toEqual(DEFAULT_TERMINAL_KEYBAR);
  expect(normalizeTerminalKeybar({ rows: ['ctrl'], autoHideWhenKeyboardClosed: 'yes' })).toEqual(DEFAULT_TERMINAL_KEYBAR);

  const normalized = normalizeTerminalKeybar({
    autoHideWhenKeyboardClosed: true,
    customKeys: [
      { id: 'custom:a', label: '  status  ', data: 'git status', appendEnter: true },
      { id: 'custom:a', label: 'dup', data: 'ignored' },
      { id: 'ctrl', label: 'shadow', data: 'x' },
      { id: 'custom:empty', label: '   ', data: 'x' },
      { id: 'custom:long', label: '12345678901234567890', data: 'echo ok' },
    ],
    rows: [
      ['ctrl', 'ctrl', 'unknown', 'custom:a', 'esc'],
      ['custom:long'],
      ['tab'],
      ['up'],
      ['down'],
    ],
  });

  expect(normalized.autoHideWhenKeyboardClosed).toBe(true);
  expect(normalized.customKeys).toHaveLength(2);
  expect(normalized.customKeys[0]).toEqual({ id: 'custom:a', label: 'status', data: 'git status', appendEnter: true });
  expect(normalized.customKeys[1]?.label).toHaveLength(TERMINAL_KEYBAR_MAX_LABEL_LEN);
  expect(normalized.rows).toHaveLength(TERMINAL_KEYBAR_MAX_ROWS);
  expect(normalized.rows[0]).toEqual(['ctrl', 'custom:a', 'esc']);
  expect(normalized.rows[1]).toEqual(['custom:long']);

  // Explicit single empty row is respected.
  expect(normalizeTerminalKeybar({ rows: [[]] }).rows).toEqual([[]]);
});

test('row management: add, reorder, remove, and max cap', () => {
  const { store } = makeStore();
  store.addRow();
  store.addRow();
  store.addRow();
  store.addRow();
  expect(store.state.get().rows).toHaveLength(TERMINAL_KEYBAR_MAX_ROWS);

  store.addKey(1, 'ctrl-c');
  store.moveRow(1, -1);
  expect(store.state.get().rows[0]).toEqual(['ctrl-c']);

  store.removeRow(0);
  expect(store.state.get().rows).toHaveLength(TERMINAL_KEYBAR_MAX_ROWS - 1);

  // Cannot remove the last remaining row.
  store.removeRow(0);
  store.removeRow(0);
  store.removeRow(0);
  expect(store.state.get().rows).toHaveLength(1);
});

test('key management: add, toggle, reorder, move across rows, and dedup', () => {
  const { store } = makeStore();
  store.applyPreset('single');
  store.addRow();

  store.addKey(0, 'ctrl-c');
  store.addKey(0, 'ctrl-c');
  expect(store.state.get().rows[0]?.filter((id) => id === 'ctrl-c')).toHaveLength(1);

  const lastIndex = (store.state.get().rows[0]?.length ?? 1) - 1;
  store.moveKey(0, lastIndex, -1);
  expect(store.state.get().rows[0]?.[lastIndex - 1]).toBe('ctrl-c');

  store.moveKeyToRow(0, lastIndex - 1, 1);
  expect(store.state.get().rows[0]).not.toContain('ctrl-c');
  expect(store.state.get().rows[1]).toEqual(['ctrl-c']);

  store.toggleKeyInRow(1, 'ctrl-c');
  expect(store.state.get().rows[1]).toEqual([]);
  store.toggleKeyInRow(1, 'alt');
  expect(store.state.get().rows[1]).toEqual(['alt']);
});

test('custom keys: create, update, resolve payload, delete, and reset', async () => {
  const { saved, store } = makeStore();
  const created = store.addCustomKey({ label: '  gs ', data: 'git status', appendEnter: true }, 0);
  expect(created).not.toBeNull();
  expect(store.state.get().rows[0]).toContain(created!.id);
  expect(resolveCustomKeyPayload(created!)).toBe('git status\r');

  expect(store.updateCustomKey(created!.id, { label: 'clear', data: '\\x0c\\e[H', parseEscapes: true })).toBe(true);
  const updated = store.state.get().customKeys.find((item) => item.id === created!.id)!;
  expect(resolveCustomKeyPayload(updated)).toBe('\x0c\x1b[H');

  // Preset switch keeps custom keys definitions.
  store.applyPreset('double');
  expect(store.state.get().customKeys).toHaveLength(1);

  store.addKey(1, created!.id);
  expect(store.state.get().rows[1]).toContain(created!.id);
  store.deleteCustomKey(created!.id);
  expect(store.state.get().customKeys).toHaveLength(0);
  expect(store.state.get().rows[1]).not.toContain(created!.id);

  // Enforce max custom keys limit.
  for (let i = 0; i < TERMINAL_KEYBAR_MAX_CUSTOM_KEYS; i += 1) {
    expect(store.addCustomKey({ label: `k${i}`, data: `echo ${i}` })).not.toBeNull();
  }
  expect(store.addCustomKey({ label: 'extra', data: 'echo extra' })).toBeNull();

  store.reset();
  expect(store.state.get()).toEqual(DEFAULT_TERMINAL_KEYBAR);
  const reloaded = makeStore(Object.fromEntries(saved));
  await reloaded.store.hydrate();
  expect(reloaded.store.state.get()).toEqual(DEFAULT_TERMINAL_KEYBAR);
});
