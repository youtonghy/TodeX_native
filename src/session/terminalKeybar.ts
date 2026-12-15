import type { IconName } from '../components/icon-data';
import { parseKeybarEscapes } from '../components/workbench/format';
import type { MessageKey } from '../i18n';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, useStore, type Store } from './store';

export const TERMINAL_KEYBAR_MAX_ROWS = 4;
export const TERMINAL_KEYBAR_MAX_CUSTOM_KEYS = 40;
export const TERMINAL_KEYBAR_MAX_LABEL_LEN = 16;
export const TERMINAL_KEYBAR_MAX_DATA_LEN = 128;

const STORAGE_KEY = 'terminal.keybar.v1';

export type KeybarCategory = 'control' | 'combo' | 'symbol' | 'action';

export type BuiltinTerminalKey = {
  id: string;
  category: KeybarCategory;
  label?: string;
  labelKey?: MessageKey;
  a11yKey?: MessageKey;
  icon?: IconName;
  kind: 'modifier' | 'bytes' | 'rawBytes' | 'action';
  data?: string;
  modifier?: 'ctrl' | 'alt';
  action?: 'paste' | 'image' | 'clear' | 'find';
  repeatable?: boolean;
};

export const BUILTIN_TERMINAL_KEYS: readonly BuiltinTerminalKey[] = [
  // Control & navigation
  { id: 'ctrl', category: 'control', label: 'Ctrl', a11yKey: 'workbench.keyCtrl', kind: 'modifier', modifier: 'ctrl' },
  { id: 'alt', category: 'control', label: 'Alt', a11yKey: 'terminalKeybar.keyAlt', kind: 'modifier', modifier: 'alt' },
  { id: 'esc', category: 'control', label: 'Esc', a11yKey: 'workbench.keyEsc', kind: 'bytes', data: '\x1b' },
  { id: 'tab', category: 'control', label: 'Tab', a11yKey: 'workbench.keyTab', kind: 'bytes', data: '\t' },
  { id: 'shift-tab', category: 'control', label: '⇧Tab', a11yKey: 'terminalKeybar.keyShiftTab', kind: 'rawBytes', data: '\x1b[Z' },
  { id: 'enter', category: 'control', label: '⏎', a11yKey: 'terminalKeybar.keyEnter', kind: 'rawBytes', data: '\r' },
  { id: 'bksp', category: 'control', label: '⌫', a11yKey: 'terminalKeybar.keyBksp', kind: 'bytes', data: '\x7f', repeatable: true },
  { id: 'del', category: 'control', label: 'Del', a11yKey: 'terminalKeybar.keyDel', kind: 'bytes', data: '\x1b[3~', repeatable: true },
  { id: 'up', category: 'control', label: '↑', a11yKey: 'workbench.keyUp', kind: 'bytes', data: '\x1b[A', repeatable: true },
  { id: 'down', category: 'control', label: '↓', a11yKey: 'workbench.keyDown', kind: 'bytes', data: '\x1b[B', repeatable: true },
  { id: 'left', category: 'control', label: '←', a11yKey: 'workbench.keyLeft', kind: 'bytes', data: '\x1b[D', repeatable: true },
  { id: 'right', category: 'control', label: '→', a11yKey: 'workbench.keyRight', kind: 'bytes', data: '\x1b[C', repeatable: true },
  { id: 'home', category: 'control', label: 'Home', a11yKey: 'terminalKeybar.keyHome', kind: 'bytes', data: '\x1b[H' },
  { id: 'end', category: 'control', label: 'End', a11yKey: 'terminalKeybar.keyEnd', kind: 'bytes', data: '\x1b[F' },
  { id: 'pgup', category: 'control', label: 'PgUp', a11yKey: 'terminalKeybar.keyPgUp', kind: 'bytes', data: '\x1b[5~', repeatable: true },
  { id: 'pgdn', category: 'control', label: 'PgDn', a11yKey: 'terminalKeybar.keyPgDn', kind: 'bytes', data: '\x1b[6~', repeatable: true },

  // Common Ctrl combos (sent verbatim without double-modifying)
  { id: 'ctrl-c', category: 'combo', label: '^C', a11yKey: 'terminalKeybar.comboCtrlC', kind: 'rawBytes', data: '\x03' },
  { id: 'ctrl-d', category: 'combo', label: '^D', a11yKey: 'terminalKeybar.comboCtrlD', kind: 'rawBytes', data: '\x04' },
  { id: 'ctrl-z', category: 'combo', label: '^Z', a11yKey: 'terminalKeybar.comboCtrlZ', kind: 'rawBytes', data: '\x1a' },
  { id: 'ctrl-l', category: 'combo', label: '^L', a11yKey: 'terminalKeybar.comboCtrlL', kind: 'rawBytes', data: '\x0c' },
  { id: 'ctrl-a', category: 'combo', label: '^A', a11yKey: 'terminalKeybar.comboCtrlA', kind: 'rawBytes', data: '\x01' },
  { id: 'ctrl-e', category: 'combo', label: '^E', a11yKey: 'terminalKeybar.comboCtrlE', kind: 'rawBytes', data: '\x05' },
  { id: 'ctrl-r', category: 'combo', label: '^R', a11yKey: 'terminalKeybar.comboCtrlR', kind: 'rawBytes', data: '\x12' },
  { id: 'ctrl-w', category: 'combo', label: '^W', a11yKey: 'terminalKeybar.comboCtrlW', kind: 'rawBytes', data: '\x17' },
  { id: 'ctrl-u', category: 'combo', label: '^U', a11yKey: 'terminalKeybar.comboCtrlU', kind: 'rawBytes', data: '\x15' },
  { id: 'ctrl-b', category: 'combo', label: '^B', a11yKey: 'terminalKeybar.comboCtrlB', kind: 'rawBytes', data: '\x02' },

  // Frequently used shell symbols
  { id: 'sym-slash', category: 'symbol', label: '/', kind: 'bytes', data: '/' },
  { id: 'sym-dash', category: 'symbol', label: '-', kind: 'bytes', data: '-' },
  { id: 'sym-pipe', category: 'symbol', label: '|', kind: 'bytes', data: '|' },
  { id: 'sym-tilde', category: 'symbol', label: '~', kind: 'bytes', data: '~' },
  { id: 'sym-underscore', category: 'symbol', label: '_', kind: 'bytes', data: '_' },
  { id: 'sym-backslash', category: 'symbol', label: '\\', kind: 'bytes', data: '\\' },
  { id: 'sym-backtick', category: 'symbol', label: '`', kind: 'bytes', data: '`' },
  { id: 'sym-dollar', category: 'symbol', label: '$', kind: 'bytes', data: '$' },
  { id: 'sym-amp', category: 'symbol', label: '&', kind: 'bytes', data: '&' },
  { id: 'sym-colon', category: 'symbol', label: ':', kind: 'bytes', data: ':' },
  { id: 'sym-semicolon', category: 'symbol', label: ';', kind: 'bytes', data: ';' },
  { id: 'sym-quote', category: 'symbol', label: '"', kind: 'bytes', data: '"' },
  { id: 'sym-squote', category: 'symbol', label: "'", kind: 'bytes', data: "'" },
  { id: 'sym-lt', category: 'symbol', label: '<', kind: 'bytes', data: '<' },
  { id: 'sym-gt', category: 'symbol', label: '>', kind: 'bytes', data: '>' },
  { id: 'sym-lbrace', category: 'symbol', label: '{', kind: 'bytes', data: '{' },
  { id: 'sym-rbrace', category: 'symbol', label: '}', kind: 'bytes', data: '}' },
  { id: 'sym-lbracket', category: 'symbol', label: '[', kind: 'bytes', data: '[' },
  { id: 'sym-rbracket', category: 'symbol', label: ']', kind: 'bytes', data: ']' },

  // Terminal actions
  { id: 'paste', category: 'action', labelKey: 'xterm.paste', a11yKey: 'xterm.paste', icon: 'clipboard-outline', kind: 'action', action: 'paste' },
  { id: 'image', category: 'action', labelKey: 'terminalKeybar.actionImage', a11yKey: 'xterm.attachImage', icon: 'image', kind: 'action', action: 'image' },
  { id: 'clear', category: 'action', labelKey: 'xterm.clear', a11yKey: 'xterm.clear', icon: 'trash-bin-outline', kind: 'action', action: 'clear' },
  { id: 'find', category: 'action', labelKey: 'xterm.find', a11yKey: 'xterm.find', icon: 'search', kind: 'action', action: 'find' },
];

export const BUILTIN_KEY_MAP: ReadonlyMap<string, BuiltinTerminalKey> = new Map(
  BUILTIN_TERMINAL_KEYS.map((key) => [key.id, key]),
);

export type CustomTerminalKey = {
  id: string;
  label: string;
  data: string;
  appendEnter?: boolean;
  parseEscapes?: boolean;
};

export type CustomTerminalKeyInput = Omit<CustomTerminalKey, 'id'>;

export type TerminalKeybarConfig = {
  rows: readonly (readonly string[])[];
  customKeys: readonly CustomTerminalKey[];
  autoHideWhenKeyboardClosed: boolean;
};

export type TerminalKeybarPresetId = 'single' | 'double' | 'vim-tmux';

export const TERMINAL_KEYBAR_PRESETS: Readonly<Record<TerminalKeybarPresetId, readonly (readonly string[])[]>> = {
  single: [['ctrl', 'esc', 'tab', 'up', 'down', 'left', 'right', 'paste', 'image']],
  double: [
    ['ctrl', 'alt', 'esc', 'tab', 'up', 'down', 'left', 'right'],
    ['ctrl-c', 'ctrl-d', 'sym-slash', 'sym-dash', 'sym-pipe', 'sym-tilde', 'paste', 'image'],
  ],
  'vim-tmux': [
    ['esc', 'ctrl', 'alt', 'tab', 'shift-tab', 'up', 'down', 'left', 'right', 'home', 'end'],
    ['ctrl-b', 'ctrl-c', 'ctrl-r', 'ctrl-l', 'sym-colon', 'sym-slash', 'sym-pipe', 'sym-dash', 'paste', 'image'],
  ],
};

export const DEFAULT_TERMINAL_KEYBAR: TerminalKeybarConfig = {
  rows: TERMINAL_KEYBAR_PRESETS.single,
  customKeys: [],
  autoHideWhenKeyboardClosed: false,
};

function sanitizeCustomKey(entry: unknown): CustomTerminalKey | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const record = entry as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id.startsWith('custom:') || record.id.length <= 'custom:'.length) return null;
  if (typeof record.label !== 'string' || typeof record.data !== 'string') return null;
  const label = record.label.trim().slice(0, TERMINAL_KEYBAR_MAX_LABEL_LEN);
  const data = record.data.slice(0, TERMINAL_KEYBAR_MAX_DATA_LEN);
  if (!label || !data) return null;
  return {
    id: record.id,
    label,
    data,
    ...(record.appendEnter === true ? { appendEnter: true } : {}),
    ...(record.parseEscapes === true ? { parseEscapes: true } : {}),
  };
}

/** Validates and normalizes persisted keybar config; falls back safely on corrupt input. */
export function normalizeTerminalKeybar(saved: unknown): TerminalKeybarConfig {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    return DEFAULT_TERMINAL_KEYBAR;
  }
  const record = saved as Record<string, unknown>;
  const customKeys: CustomTerminalKey[] = [];
  const customIds = new Set<string>();
  if (Array.isArray(record.customKeys)) {
    for (const raw of record.customKeys) {
      if (customKeys.length >= TERMINAL_KEYBAR_MAX_CUSTOM_KEYS) break;
      const item = sanitizeCustomKey(raw);
      if (!item || BUILTIN_KEY_MAP.has(item.id) || customIds.has(item.id)) continue;
      customIds.add(item.id);
      customKeys.push(item);
    }
  }

  const validId = (id: unknown): id is string =>
    typeof id === 'string' && (BUILTIN_KEY_MAP.has(id) || customIds.has(id));

  let rows: string[][] | null = null;
  if (Array.isArray(record.rows) && record.rows.length > 0) {
    const arrayRows = record.rows.slice(0, TERMINAL_KEYBAR_MAX_ROWS).filter(Array.isArray);
    if (arrayRows.length > 0) {
      rows = arrayRows.map((rawRow) => {
        const seen = new Set<string>();
        const clean: string[] = [];
        for (const id of rawRow) {
          if (!validId(id) || seen.has(id)) continue;
          seen.add(id);
          clean.push(id);
        }
        return clean;
      });
    }
  }

  return {
    rows: rows ?? DEFAULT_TERMINAL_KEYBAR.rows.map((row) => [...row]),
    customKeys,
    autoHideWhenKeyboardClosed: record.autoHideWhenKeyboardClosed === true,
  };
}

/** Resolves the byte string a custom key sends when tapped. */
export function resolveCustomKeyPayload(key: Pick<CustomTerminalKey, 'data' | 'appendEnter' | 'parseEscapes'>): string {
  const base = key.parseEscapes ? parseKeybarEscapes(key.data) : key.data;
  return key.appendEnter ? `${base}\r` : base;
}

/**
 * Per-device terminal quick-action bar configuration (multi-row key layout,
 * custom keys, and auto-hide behavior), kept separate from `preferences.v1`.
 */
export class TerminalKeybarStore {
  readonly state: Store<TerminalKeybarConfig> = createStore<TerminalKeybarConfig>(DEFAULT_TERMINAL_KEYBAR);
  private changed = false;
  private nextCustomSeq = 0;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    const saved = await this.kv.getJson(STORAGE_KEY).catch(() => null);
    if (!this.changed && saved) {
      this.state.set(normalizeTerminalKeybar(saved));
    }
  }

  setAutoHide(enabled: boolean): void {
    const current = this.state.get();
    if (current.autoHideWhenKeyboardClosed === enabled) return;
    this.update({ ...current, autoHideWhenKeyboardClosed: enabled });
  }

  applyPreset(presetId: TerminalKeybarPresetId): void {
    const preset = TERMINAL_KEYBAR_PRESETS[presetId];
    const current = this.state.get();
    this.update({
      ...current,
      rows: preset.map((row) => [...row]),
    });
  }

  addRow(): void {
    const current = this.state.get();
    if (current.rows.length >= TERMINAL_KEYBAR_MAX_ROWS) return;
    this.update({ ...current, rows: [...current.rows, []] });
  }

  removeRow(rowIndex: number): void {
    const current = this.state.get();
    if (current.rows.length <= 1 || rowIndex < 0 || rowIndex >= current.rows.length) return;
    this.update({
      ...current,
      rows: current.rows.filter((_, index) => index !== rowIndex),
    });
  }

  moveRow(rowIndex: number, step: -1 | 1): void {
    const current = this.state.get();
    const target = rowIndex + step;
    if (rowIndex < 0 || rowIndex >= current.rows.length || target < 0 || target >= current.rows.length) return;
    const rows = current.rows.map((row) => [...row]);
    const item = rows[rowIndex];
    const other = rows[target];
    if (!item || !other) return;
    rows[rowIndex] = other;
    rows[target] = item;
    this.update({ ...current, rows });
  }

  addKey(rowIndex: number, keyId: string): void {
    const current = this.state.get();
    const row = current.rows[rowIndex];
    if (!row || !this.isValidKeyId(current, keyId) || row.includes(keyId)) return;
    const rows = current.rows.map((items, index) => (index === rowIndex ? [...items, keyId] : [...items]));
    this.update({ ...current, rows });
  }

  removeKey(rowIndex: number, keyIndex: number): void {
    const current = this.state.get();
    const row = current.rows[rowIndex];
    if (!row || keyIndex < 0 || keyIndex >= row.length) return;
    const rows = current.rows.map((items, index) => (
      index === rowIndex ? items.filter((_, i) => i !== keyIndex) : [...items]
    ));
    this.update({ ...current, rows });
  }

  toggleKeyInRow(rowIndex: number, keyId: string): void {
    const current = this.state.get();
    const row = current.rows[rowIndex];
    if (!row || !this.isValidKeyId(current, keyId)) return;
    const existing = row.indexOf(keyId);
    if (existing >= 0) this.removeKey(rowIndex, existing);
    else this.addKey(rowIndex, keyId);
  }

  moveKey(rowIndex: number, keyIndex: number, step: -1 | 1): void {
    const current = this.state.get();
    const row = current.rows[rowIndex];
    const target = keyIndex + step;
    if (!row || keyIndex < 0 || keyIndex >= row.length || target < 0 || target >= row.length) return;
    const nextRow = [...row];
    const item = nextRow[keyIndex];
    const other = nextRow[target];
    if (!item || !other) return;
    nextRow[keyIndex] = other;
    nextRow[target] = item;
    const rows = current.rows.map((items, index) => (index === rowIndex ? nextRow : [...items]));
    this.update({ ...current, rows });
  }

  moveKeyToRow(fromRow: number, keyIndex: number, toRow: number): void {
    if (fromRow === toRow) return;
    const current = this.state.get();
    const source = current.rows[fromRow];
    const target = current.rows[toRow];
    if (!source || !target) return;
    const keyId = source[keyIndex];
    if (!keyId) return;
    const rows = current.rows.map((items, index) => {
      if (index === fromRow) return items.filter((_, i) => i !== keyIndex);
      if (index === toRow) return items.includes(keyId) ? [...items] : [...items, keyId];
      return [...items];
    });
    this.update({ ...current, rows });
  }

  addCustomKey(input: CustomTerminalKeyInput, rowIndex?: number): CustomTerminalKey | null {
    const current = this.state.get();
    if (current.customKeys.length >= TERMINAL_KEYBAR_MAX_CUSTOM_KEYS) return null;
    const label = input.label.trim().slice(0, TERMINAL_KEYBAR_MAX_LABEL_LEN);
    const data = input.data.slice(0, TERMINAL_KEYBAR_MAX_DATA_LEN);
    if (!label || !data) return null;
    const existing = new Set(current.customKeys.map((item) => item.id));
    let id = '';
    do {
      this.nextCustomSeq += 1;
      id = `custom:${Date.now().toString(36)}-${this.nextCustomSeq}`;
    } while (existing.has(id));
    const created: CustomTerminalKey = {
      id,
      label,
      data,
      ...(input.appendEnter ? { appendEnter: true } : {}),
      ...(input.parseEscapes ? { parseEscapes: true } : {}),
    };
    const rows = current.rows.map((items, index) => (
      rowIndex !== undefined && index === rowIndex ? [...items, id] : [...items]
    ));
    this.update({
      ...current,
      customKeys: [...current.customKeys, created],
      rows,
    });
    return created;
  }

  updateCustomKey(id: string, patch: CustomTerminalKeyInput): boolean {
    const current = this.state.get();
    if (!current.customKeys.some((item) => item.id === id)) return false;
    const label = patch.label.trim().slice(0, TERMINAL_KEYBAR_MAX_LABEL_LEN);
    const data = patch.data.slice(0, TERMINAL_KEYBAR_MAX_DATA_LEN);
    if (!label || !data) return false;
    const updated: CustomTerminalKey = {
      id,
      label,
      data,
      ...(patch.appendEnter ? { appendEnter: true } : {}),
      ...(patch.parseEscapes ? { parseEscapes: true } : {}),
    };
    this.update({
      ...current,
      customKeys: current.customKeys.map((item) => (item.id === id ? updated : item)),
    });
    return true;
  }

  deleteCustomKey(id: string): void {
    const current = this.state.get();
    if (!current.customKeys.some((item) => item.id === id)) return;
    this.update({
      ...current,
      customKeys: current.customKeys.filter((item) => item.id !== id),
      rows: current.rows.map((items) => items.filter((entry) => entry !== id)),
    });
  }

  reset(): void {
    this.changed = true;
    this.state.set(DEFAULT_TERMINAL_KEYBAR);
    void this.kv.remove(STORAGE_KEY).catch(() => undefined);
  }

  private isValidKeyId(config: TerminalKeybarConfig, keyId: string): boolean {
    return BUILTIN_KEY_MAP.has(keyId) || config.customKeys.some((item) => item.id === keyId);
  }

  private update(next: TerminalKeybarConfig): void {
    this.changed = true;
    const normalized = normalizeTerminalKeybar(next);
    this.state.set(normalized);
    void this.kv.setJson(STORAGE_KEY, normalized).catch(() => undefined);
  }
}

export const terminalKeybar = new TerminalKeybarStore();

export function useTerminalKeybar(): TerminalKeybarConfig {
  return useStore(terminalKeybar.state);
}
