import { isConflictError } from '@todex/protocol/connectionError';
import type {
  DshPluginConfigDocument,
  DshPluginConfigId,
  DshPluginList,
  DshPluginOperation,
  DshPluginRow,
  V2ApiClient,
} from '@todex/protocol/v2';
import { t, type MessageKey } from '../i18n';
import type { FieldGroup, Notify, SettingsObject, Timers } from './cliSettings';
import type { PluginConfigState } from './piPlugins';
import { OperationPoller } from './pluginOperations';
import { createStore, type Store } from './store';

/*
 * DeepSeek Harness's Plugins section, ported from the desktop's
 * `lib/dshPlugins.ts` and `components/cli/DshPluginsTab.tsx`
 * (`useDshPlugins`): plugin rows, bundles, install / remove / version
 * exemptions polled every 1.5 s, and the settings pages of known plugins.
 */

/**
 * Settings pages of known DeepSeek Harness plugins. The backend serves the
 * composed values and pins the whole row config on save, so each page edits
 * only the fields listed here.
 */
export const DSH_PLUGIN_PAGES: Record<DshPluginConfigId, { groups: FieldGroup[] }> = {
  web: {
    groups: [
      {
        id: 'providers',
        fields: [
          { kind: 'enum', path: ['searchProvider'], options: ['deepseek-official', 'deepseek-search-api'] },
          { kind: 'enum', path: ['fetchProvider'], options: ['http', 'deepseek-fetch-api'] },
        ],
      },
    ],
  },
  'web-deepseek-api': {
    groups: [
      {
        id: 'api',
        fields: [
          { kind: 'bool', path: ['sendOriginalQuestion'] },
          { kind: 'text', path: ['baseURL'], placeholder: 'https://api.deepseek.com/v1/tools' },
        ],
      },
    ],
  },
};

export function isDshPluginConfigId(id: string | undefined): id is DshPluginConfigId {
  return id !== undefined && id in DSH_PLUGIN_PAGES;
}

/** Bundle package or patch file name a row came from, for grouping. */
export function dshRowSourceLabel(row: DshPluginRow): string {
  if (row.sourceLayer === 'bundle') return row.source;
  return row.source.split(/[\\/]/).slice(-3).join('/');
}

/** Rows matching a free-text filter on id, module or source. */
export function filterDshRows(rows: readonly DshPluginRow[], query: string): DshPluginRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter((row) => [row.id ?? '', row.name, row.source].some((value) => value.toLowerCase().includes(needle)));
}

/** Filtered rows grouped by where they came from, in first-seen order. */
export function groupDshRows(rows: readonly DshPluginRow[], query: string): [string, DshPluginRow[]][] {
  const byLabel = new Map<string, DshPluginRow[]>();
  for (const row of filterDshRows(rows, query)) {
    const label = dshRowSourceLabel(row);
    byLabel.set(label, [...(byLabel.get(label) ?? []), row]);
  }
  return [...byLabel.entries()];
}

export type DshConfirm =
  | { action: 'install' | 'remove'; source: string }
  | { action: 'allow-version' | 'revoke-version'; source: string; runtimeVersion: string };

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);
const key = (value: string): MessageKey => value as MessageKey;

export type DshPluginsApi = Pick<
  V2ApiClient,
  'listDshPlugins' | 'setDshPluginState' | 'setDshBundleSelected' | 'startDshPluginOperation' | 'getDshPluginOperation'
>;

export type DshPluginsState = { list?: DshPluginList; loadError?: string; toggling?: string };

export class DshPlugins {
  readonly state: Store<DshPluginsState> = createStore<DshPluginsState>({});
  readonly operation: OperationPoller<DshPluginOperation>;

  constructor(private readonly api: () => DshPluginsApi | null, private readonly notify: Notify, timers?: Timers) {
    this.operation = new OperationPoller<DshPluginOperation>({
      timers,
      read: (id) => this.client().getDshPluginOperation(id),
      onReadFailed: (operation, error) => ({ ...operation, status: 'failed', error: errorText(error, t('dshPlugins.readFailed')) }),
      onFinished: async (next) => {
        const name = next.source;
        if (next.status === 'succeeded') this.notify({ status: 'success', title: t(key(`dshPlugins.done.${next.action}`), { name }) });
        // A version refusal is shown as an alert offering the exemption instead.
        else if (!next.incompatible?.length) this.notify({ status: 'danger', title: t('dshPlugins.operationFailed', { name, message: next.error ?? '' }) });
        await this.load();
      },
    });
  }

  async load(): Promise<void> {
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const list = await this.client().listDshPlugins();
      this.state.set((state) => ({ ...state, list }));
    } catch (error) {
      this.state.set((state) => ({ ...state, loadError: errorText(error, t('dshPlugins.readFailed')) }));
    }
  }

  toggleRow(id: string, enabled: boolean): Promise<void> {
    return this.write(`row:${id}`, (api, list) => api.setDshPluginState(list.revision, id, enabled));
  }

  toggleBundle(name: string, enabled: boolean): Promise<void> {
    return this.write(`bundle:${name}`, (api, list) => api.setDshBundleSelected(list.manifestRevision, name, enabled));
  }

  async startOperation(request: DshConfirm): Promise<boolean> {
    try {
      const options = 'runtimeVersion' in request ? { runtimeVersion: request.runtimeVersion, acceptRisk: request.action === 'allow-version' } : {};
      this.operation.track(await this.client().startDshPluginOperation(request.action, request.source, options));
      return true;
    } catch (error) {
      this.notify({ status: 'danger', title: errorText(error, t('dshPlugins.saveFailed')) });
      return false;
    }
  }

  dispose(): void {
    this.operation.dispose();
  }

  private async write(id: string, work: (api: DshPluginsApi, list: DshPluginList) => Promise<DshPluginList>): Promise<void> {
    const { list } = this.state.get();
    const api = this.api();
    if (!list || !api) return;
    this.state.set((state) => ({ ...state, toggling: id }));
    try {
      const next = await work(api, list);
      this.state.set((state) => ({ ...state, list: next }));
    } catch (error) {
      if (isConflictError(error)) {
        this.notify({ status: 'warning', title: t('dshPlugins.conflict') });
        await this.load();
      } else {
        this.notify({ status: 'danger', title: errorText(error, t('dshPlugins.saveFailed')) });
      }
    } finally {
      this.state.set((state) => ({ ...state, toggling: undefined }));
    }
  }

  private client(): DshPluginsApi {
    const api = this.api();
    if (!api) throw new Error(t('history.notConnected'));
    return api;
  }
}

export type DshPluginConfigApi = Pick<V2ApiClient, 'getDshPluginConfig' | 'patchDshPluginConfig'>;

/** The page's top-level fields that differ from the composed values; `null` restores one. */
export function dshPluginPatch(id: DshPluginConfigId, saved: SettingsObject, draft: SettingsObject): SettingsObject {
  const fields = DSH_PLUGIN_PAGES[id].groups.flatMap((group) => group.fields.map((field) => field.path[0])).filter((field): field is string => field !== undefined);
  return Object.fromEntries(fields
    .filter((field) => JSON.stringify(draft[field]) !== JSON.stringify(saved[field]))
    .map((field) => [field, draft[field] ?? null]));
}

/** A known dsh plugin's settings page; a stale revision reloads and keeps the edits on top. */
export class DshPluginConfigEditor {
  readonly state: Store<PluginConfigState<DshPluginConfigDocument>> = createStore<PluginConfigState<DshPluginConfigDocument>>({ draft: {}, saving: false });

  constructor(readonly id: DshPluginConfigId, private readonly api: () => DshPluginConfigApi | null, private readonly notify: Notify) {}

  async load(): Promise<void> {
    this.state.set((state) => ({ ...state, loadError: undefined }));
    try {
      const api = this.api();
      if (!api) throw new Error(t('history.notConnected'));
      const doc = await api.getDshPluginConfig(this.id);
      this.state.set((state) => ({ ...state, doc, draft: doc.config }));
    } catch (error) {
      this.state.set((state) => ({ ...state, loadError: errorText(error, t('dshPlugins.readFailed')) }));
    }
  }

  setDraft(update: (draft: SettingsObject) => SettingsObject): void {
    this.state.set((state) => ({ ...state, draft: update(state.draft) }));
  }

  patch(state = this.state.get()): SettingsObject {
    return state.doc ? dshPluginPatch(this.id, state.doc.config, state.draft) : {};
  }

  dirty(state = this.state.get()): boolean {
    return Object.keys(this.patch(state)).length > 0;
  }

  canSave(state = this.state.get()): boolean {
    return Boolean(state.doc) && !state.doc?.overridden && this.dirty(state) && !state.saving;
  }

  async save(): Promise<boolean> {
    const state = this.state.get();
    const api = this.api();
    const { doc } = state;
    if (!api || !doc || !this.canSave(state)) return false;
    const patch = this.patch(state);
    this.state.set((current) => ({ ...current, saving: true }));
    try {
      const next = await api.patchDshPluginConfig(this.id, doc.revision, patch);
      this.state.set((current) => ({ ...current, doc: next, draft: next.config }));
      this.notify({ status: 'success', title: t('dshPlugins.pageSaved', { name: this.id }) });
      return true;
    } catch (error) {
      if (!isConflictError(error)) {
        this.notify({ status: 'danger', title: errorText(error, t('dshPlugins.saveFailed')) });
        return false;
      }
      // Changed elsewhere: reload and keep the edits on top for review. The
      // desktop lays its whole draft over the new values; replaying only the
      // changed fields keeps what changed elsewhere in the fields left alone.
      try {
        const latest = await api.getDshPluginConfig(this.id);
        const replayed = { ...latest.config };
        for (const [field, value] of Object.entries(patch)) {
          if (value === null) delete replayed[field];
          else replayed[field] = value;
        }
        this.state.set((current) => ({ ...current, doc: latest, draft: replayed }));
        this.notify({ status: 'warning', title: t('dshPlugins.conflict') });
      } catch (reloadError) {
        this.notify({ status: 'danger', title: errorText(reloadError, t('dshPlugins.readFailed')) });
      }
      return false;
    } finally {
      this.state.set((current) => ({ ...current, saving: false }));
    }
  }
}
