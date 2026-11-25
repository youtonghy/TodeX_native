import {
  CONFIG_SYNC_CATEGORIES,
  applyConfigSync,
  collectConfigSync,
  isConfigSyncSelectable,
  nextConfigSyncBaseline,
  planConfigSync,
  type ConfigSyncBackend,
  type ConfigSyncBaseline,
  type ConfigSyncCategory,
  type ConfigSyncResult,
  type ConfigSyncSnapshot,
} from '@todex/protocol/configSync';
import { t } from '../i18n';
import type { KeyValueStore } from '../platform/storage';
import type { BackendProfile } from './backends';
import { configSyncRows, type ConfigSyncRow } from './configSyncView';
import { createStore, type Store } from './store';

/** Why a backend cannot take part in a sync; null when it can. */
export type ConfigSyncIneligible = 'unpaired' | 'disconnected' | null;

/** What one side of the view has read from its backend. */
export type ConfigSyncSide = {
  backendId: string;
  snapshot: ConfigSyncSnapshot | null;
  loading: boolean;
  failure: string;
};

/** Where the sync page starts (e.g. "sync agent config to this backend"). */
export type ConfigSyncPreset = {
  sourceId: string;
  targetId: string;
  /** Categories preselected for writing; the others stay visible but unticked. */
  categories: ConfigSyncCategory[];
};

/** What "sync agent config to a new backend" preselects; SSH hosts are left
 * out because the target rarely holds the matching private keys. */
export const AGENT_CONFIG_CATEGORIES: ConfigSyncCategory[] = ['accounts', 'settings', 'mcp', 'skills'];

/**
 * The backend to copy agent config from (the desktop's `agentConfigSource`):
 * another of `candidates` than `targetId`, a connected one first. The desktop
 * prefers the one that connected most recently; the phone keeps no such
 * time, so it takes the first connected one in list order.
 */
export function agentConfigSource(
  candidates: readonly BackendProfile[],
  targetId: string,
  isOpen: (backendId: string) => boolean,
): BackendProfile | undefined {
  const others = candidates.filter((profile) => profile.id !== targetId);
  return others.find((profile) => isOpen(profile.id)) ?? others[0];
}

export type ConfigSyncState = {
  source: ConfigSyncSide;
  target: ConfigSyncSide;
  sourceBlocked: ConfigSyncIneligible;
  targetBlocked: ConfigSyncIneligible;
  /** Every item lined up with its counterpart; empty until both sides are read. */
  rows: ConfigSyncRow[];
  selected: ReadonlySet<string>;
  results: ReadonlyMap<string, ConfigSyncResult>;
  /** Both sides are read and lined up. */
  ready: boolean;
  applying: boolean;
  /** Set once a write finishes; picking, swapping or refreshing clears it. */
  applied: boolean;
  progress: { done: number; total: number } | null;
};

export type ConfigSyncDeps = {
  /** Backends the view can pick, in display order. */
  backendIds: () => string[];
  ineligible: (backendId: string) => ConfigSyncIneligible;
  /** The backend's API and scratch workspace; null while it is not connected. */
  backend: (backendId: string) => ConfigSyncBackend | null;
  storage: Pick<KeyValueStore, 'getJson' | 'setJson'>;
  collect?: typeof collectConfigSync;
  apply?: typeof applyConfigSync;
};

/** Baselines per `source → target` pair: content hashes only, never values. */
type StoredBaselines = Record<string, ConfigSyncBaseline>;
type Side = 'source' | 'target';

/** Storage key of the baselines (the desktop's `<prefix>.configSync.v1`). */
export const CONFIG_SYNC_STORAGE_KEY = 'configSync.v1';

const pairKey = (sourceId: string, targetId: string) => `${sourceId}->${targetId}`;

const emptySide = (backendId: string): ConfigSyncSide => ({ backendId, snapshot: null, loading: false, failure: '' });

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function storedBaselines(value: unknown): StoredBaselines {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as StoredBaselines : {};
}

/**
 * One-way config sync between two backends, ported from the desktop's
 * `useConfigSync` as a class: each side is read as soon as it is picked and
 * connected, every item is lined up with its counterpart, and the ticked ones
 * are written to the target. Values read from the backends (secrets
 * included) live in memory only; the stored baseline holds content hashes.
 */
export class ConfigSync {
  readonly state: Store<ConfigSyncState>;
  /** Categories ticked by default and shown open (a preset narrows them). */
  readonly categories: ConfigSyncCategory[];
  private baselines: StoredBaselines = {};
  // The user's ticks, valid only for the rows they were made on.
  private picks: { rows: ConfigSyncRow[]; keys: Set<string> } | null = null;
  private lined: { source: ConfigSyncSnapshot | null; target: ConfigSyncSnapshot | null; baseline: ConfigSyncBaseline | undefined; rows: ConfigSyncRow[]; defaults: Set<string> } | null = null;
  // Each read or write bumps its side's counter; one that is no longer current drops its result.
  private runs: Record<Side, number> = { source: 0, target: 0 };
  private disposed = false;
  private readonly collect: typeof collectConfigSync;
  private readonly write: typeof applyConfigSync;

  constructor(private readonly deps: ConfigSyncDeps, preset?: ConfigSyncPreset) {
    this.collect = deps.collect ?? collectConfigSync;
    this.write = deps.apply ?? applyConfigSync;
    this.categories = preset
      ? CONFIG_SYNC_CATEGORIES.filter((category) => preset.categories.includes(category))
      : [...CONFIG_SYNC_CATEGORIES];
    const ids = deps.backendIds();
    const firstOther = (excluded: string | undefined) => ids.find((id) => id !== excluded) ?? '';
    const sourceId = preset && ids.includes(preset.sourceId) ? preset.sourceId : firstOther(preset?.targetId);
    const targetId = preset && ids.includes(preset.targetId) && preset.targetId !== sourceId ? preset.targetId : firstOther(sourceId);
    this.state = createStore(this.derive({
      source: emptySide(sourceId),
      target: emptySide(targetId),
      results: new Map(),
      applying: false,
      applied: false,
      progress: null,
    }));
  }

  /** Loads the stored baselines, then reads whichever sides can be read. */
  async start(): Promise<void> {
    try {
      this.baselines = storedBaselines(await this.deps.storage.getJson(CONFIG_SYNC_STORAGE_KEY));
    } catch {
      // Without baselines every difference reads as new or update: still safe.
      this.baselines = {};
    }
    if (this.disposed) return;
    this.update({});
    this.poke();
  }

  dispose(): void {
    this.disposed = true;
    this.runs.source += 1;
    this.runs.target += 1;
  }

  /**
   * Re-checks the backends after a pairing or link change: a removed backend
   * leaves the view, and a side that became readable reads itself.
   */
  poke(): void {
    if (this.disposed) return;
    const ids = this.deps.backendIds();
    const { source, target } = this.state.get();
    const firstOther = (excluded: string) => ids.find((id) => id !== excluded) ?? '';
    if (!ids.includes(source.backendId)) {
      this.runs.source += 1;
      this.update({ source: emptySide(firstOther(target.backendId)) });
    } else if (!ids.includes(target.backendId)) {
      this.runs.target += 1;
      this.update({ target: emptySide(firstOther(source.backendId)) });
    } else {
      this.update({});
    }
    const state = this.state.get();
    for (const side of ['source', 'target'] as const) {
      const current = state[side];
      const blocked = side === 'source' ? state.sourceBlocked : state.targetBlocked;
      if (current.backendId && !blocked && !current.snapshot && !current.failure && !current.loading) void this.read(side, current.backendId);
    }
  }

  setSourceId(backendId: string): void {
    this.pick('source', backendId);
  }

  setTargetId(backendId: string): void {
    this.pick('target', backendId);
  }

  swap(): void {
    if (this.state.get().applying) return;
    this.runs.source += 1;
    this.runs.target += 1;
    const { source, target } = this.state.get();
    // Snapshots belong to backends, not to sides: swapping needs no new read.
    this.update({
      source: { ...target, loading: false, snapshot: target.loading ? null : target.snapshot },
      target: { ...source, loading: false, snapshot: source.loading ? null : source.snapshot },
      results: new Map(),
      applied: false,
    });
    this.poke();
  }

  /** Drops both reads so each side reads again. */
  refresh(): void {
    if (this.state.get().applying) return;
    this.runs.source += 1;
    this.runs.target += 1;
    const { source, target } = this.state.get();
    this.update({ source: emptySide(source.backendId), target: emptySide(target.backendId), results: new Map(), applied: false });
    this.poke();
  }

  toggleEntries(keys: readonly string[], on: boolean): void {
    const { rows, selected, applying } = this.state.get();
    if (applying) return;
    const next = new Set(selected);
    for (const key of keys) {
      const row = rows.find((item) => item.key === key);
      if (!row?.entry || !isConfigSyncSelectable(row.entry.status)) continue;
      if (on) next.add(key); else next.delete(key);
    }
    this.picks = { rows, keys: next };
    this.update({});
  }

  /**
   * Writes the ticked entries to the target one at a time (a failure never
   * stops the rest), reads the target again and records the new baseline.
   */
  async apply(): Promise<void> {
    const state = this.state.get();
    if (!state.ready || state.applying) return;
    const entries = state.rows.flatMap((row) => (row.entry ? [row.entry] : []));
    const chosen = entries.filter((entry) => state.selected.has(entry.key));
    if (!chosen.length) return;
    const sourceId = state.source.backendId;
    const targetId = state.target.backendId;
    const current = ++this.runs.target;
    this.update({ applying: true, applied: false, results: new Map(), progress: { done: 0, total: chosen.length } });
    let written: ConfigSyncResult[] = [];
    let after: ConfigSyncSnapshot | null = null;
    try {
      const backend = this.deps.backend(targetId);
      if (!backend) throw new Error(t('configSync.disconnected'));
      written = await this.write(backend, chosen, (done) => {
        if (!this.disposed && this.runs.target === current) this.update({ progress: { done, total: chosen.length } });
      });
      // Re-read the target: the baseline holds what it actually stored, and the view shows it.
      after = await this.collect(backend, CONFIG_SYNC_CATEGORIES);
      const key = pairKey(sourceId, targetId);
      const stored = storedBaselines(await this.deps.storage.getJson(CONFIG_SYNC_STORAGE_KEY));
      const next = { ...stored, [key]: nextConfigSyncBaseline(stored[key] ?? {}, entries, written, after) };
      await this.deps.storage.setJson(CONFIG_SYNC_STORAGE_KEY, next);
      this.baselines = next;
    } catch (error) {
      const message = errorText(error);
      const reported = new Set(written.map((result) => result.key));
      written = [...written, ...chosen.filter((entry) => !reported.has(entry.key)).map((entry) => ({ key: entry.key, ok: false, error: message }))];
    }
    if (this.disposed) return;
    const snapshot = after;
    this.update({
      ...(snapshot && this.runs.target === current && this.state.get().target.backendId === targetId
        ? { target: { ...this.state.get().target, snapshot } }
        : {}),
      results: new Map(written.map((result) => [result.key, result])),
      progress: null,
      applying: false,
      applied: true,
    });
  }

  private pick(side: Side, backendId: string): void {
    const { source, target, applying } = this.state.get();
    if (applying || backendId === (side === 'source' ? source : target).backendId) return;
    // Picking the other side's backend swaps the two.
    if (backendId === (side === 'source' ? target : source).backendId) {
      this.swap();
      return;
    }
    this.runs[side] += 1;
    this.update({ [side]: emptySide(backendId), results: new Map(), applied: false });
    this.poke();
  }

  private async read(side: Side, backendId: string): Promise<void> {
    const current = ++this.runs[side];
    const setSide = (change: (prev: ConfigSyncSide) => ConfigSyncSide) => {
      const prev = this.state.get()[side];
      if (prev.backendId === backendId) this.update({ [side]: change(prev) });
    };
    setSide((prev) => ({ ...prev, loading: true, failure: '' }));
    try {
      const backend = this.deps.backend(backendId);
      if (!backend) throw new Error(t('configSync.disconnected'));
      const snapshot = await this.collect(backend, CONFIG_SYNC_CATEGORIES);
      if (this.disposed || this.runs[side] !== current) return;
      setSide(() => ({ backendId, snapshot, loading: false, failure: '' }));
    } catch (error) {
      if (this.disposed || this.runs[side] !== current) return;
      setSide((prev) => ({ ...prev, loading: false, failure: errorText(error) }));
    }
  }

  private update(change: Partial<Pick<ConfigSyncState, 'source' | 'target' | 'results' | 'applying' | 'applied' | 'progress'>>): void {
    const prev = this.state.get();
    this.state.set(this.derive({ ...prev, ...change }));
  }

  /** Fills in what follows from the sides: eligibility, rows and ticks. */
  private derive(base: Pick<ConfigSyncState, 'source' | 'target' | 'results' | 'applying' | 'applied' | 'progress'>): ConfigSyncState {
    const { source, target } = base;
    const distinct = source.backendId !== target.backendId;
    const baseline = this.baselines[pairKey(source.backendId, target.backendId)];
    const sourceSnapshot = distinct ? source.snapshot : null;
    const targetSnapshot = distinct ? target.snapshot : null;
    let lined = this.lined;
    if (!lined || lined.source !== sourceSnapshot || lined.target !== targetSnapshot || lined.baseline !== baseline) {
      const rows = sourceSnapshot && targetSnapshot ? configSyncRows(planConfigSync(sourceSnapshot, targetSnapshot, baseline), targetSnapshot) : [];
      // Fresh rows start from the plan's own picks, within the preselected categories.
      const defaults = new Set(rows.filter((row) => row.entry?.selected && this.categories.includes(row.category)).map((row) => row.key));
      lined = { source: sourceSnapshot, target: targetSnapshot, baseline, rows, defaults };
      this.lined = lined;
    }
    const selected = this.picks?.rows === lined.rows ? this.picks.keys : lined.defaults;
    return {
      ...base,
      sourceBlocked: source.backendId ? this.deps.ineligible(source.backendId) : null,
      targetBlocked: target.backendId ? this.deps.ineligible(target.backendId) : null,
      rows: lined.rows,
      selected,
      ready: Boolean(source.snapshot && target.snapshot) && !source.loading && !target.loading && distinct,
    };
  }
}
