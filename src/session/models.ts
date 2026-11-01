import type { PermissionMode, ProviderCapabilities, ProviderDescriptor, ProviderKind, ProviderModelDescriptor, WorkMode } from '@todex/protocol/v2';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import type { HistoryLinks } from './historyKeys';
import { createStore, type Store } from './store';

export type ModelChoice = { model: string; reasoningEffort: string };

const PREFS_KEY = 'chat.modelPrefs.v1';
const RUN_MODES_KEY = 'chat.runModes.v1';

export type PermissionConfig = ProviderCapabilities['permissionConfig'];
/** Permission and work mode of the next prompt; no permission mode when the agent declares none. */
export type RunModes = { permissionMode: PermissionMode | null; workMode: WorkMode };

/** Permission modes in menu order (the desktop's `PERMISSION_MODES`). */
export const PERMISSION_MODES: readonly PermissionMode[] = ['ask', 'accept-edits', 'auto', 'full-access'];

const isPermissionMode = (value: unknown): value is PermissionMode => typeof value === 'string' && (PERMISSION_MODES as readonly string[]).includes(value);

function isRunModes(value: unknown): value is RunModes {
  return typeof value === 'object' && value !== null
    && 'permissionMode' in value && (value.permissionMode === null || isPermissionMode(value.permissionMode))
    && 'workMode' in value && (value.workMode === 'plan' || value.workMode === 'implement');
}

/** The modes an agent offers, in menu order. */
export function permissionModes(config: PermissionConfig): PermissionMode[] {
  return PERMISSION_MODES.filter((mode) => config?.modes?.includes(mode));
}

/**
 * The remembered modes when the agent still supports them, else its default
 * permission mode and `implement` (the desktop's `rememberedRunModes`).
 */
export function resolveRunModes(config: PermissionConfig, remembered: RunModes | undefined): RunModes {
  const modes = permissionModes(config);
  const permissionMode = remembered?.permissionMode && modes.includes(remembered.permissionMode)
    ? remembered.permissionMode
    : config?.defaultMode && modes.includes(config.defaultMode) ? config.defaultMode : modes[0] ?? null;
  const workMode = remembered?.workMode === 'plan' && config?.supportsPlan ? 'plan' : 'implement';
  return { permissionMode, workMode };
}

function isModelChoice(value: unknown): value is ModelChoice {
  return typeof value === 'object' && value !== null
    && 'model' in value && typeof value.model === 'string'
    && 'reasoningEffort' in value && typeof value.reasoningEffort === 'string';
}
const prefKey = (backendId: string, provider: string) => `${backendId}:${provider}`;

/** Agents a conversation can start with on this backend (available ones first). */
export function startableProviders(providers: readonly ProviderDescriptor[]): ProviderDescriptor[] {
  return [...providers].sort((a, b) => Number(b.available) - Number(a.available));
}

/** The remembered choice when it still exists, else the provider's default model and effort. */
export function resolveChoice(models: readonly ProviderModelDescriptor[], remembered: ModelChoice | undefined): ModelChoice {
  const model = models.find((item) => item.id === remembered?.model) ?? models.find((item) => item.isDefault) ?? models[0];
  if (!model) return { model: '', reasoningEffort: '' };
  const efforts = model.supportedReasoningEfforts;
  const reasoningEffort = remembered?.model === model.id && remembered.reasoningEffort && efforts.includes(remembered.reasoningEffort)
    ? remembered.reasoningEffort
    : model.defaultReasoningEffort && efforts.includes(model.defaultReasoningEffort) ? model.defaultReasoningEffort : '';
  return { model: model.id, reasoningEffort };
}

/**
 * Model catalogs per backend and agent, and the last model / effort and run
 * modes chosen for each (remembered per backend and agent, as on the desktop). The
 * catalog comes from the backend's provider list; the live one
 * (`/v2/providers/models`) replaces it once read.
 */
export class ModelCatalog {
  readonly prefs: Store<Record<string, ModelChoice>> = createStore<Record<string, ModelChoice>>({});
  readonly live: Store<Record<string, ProviderModelDescriptor[]>> = createStore<Record<string, ProviderModelDescriptor[]>>({});
  readonly runModes: Store<Record<string, RunModes>> = createStore<Record<string, RunModes>>({});

  constructor(private readonly links: HistoryLinks, private readonly kv: KeyValueStore = keyValueStore) {}

  attach(): void {
    void this.kv.getJson(PREFS_KEY).then((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const entries = Object.entries(value).filter((entry): entry is [string, ModelChoice] => isModelChoice(entry[1]));
      this.prefs.set(Object.fromEntries(entries));
    });
    void this.kv.getJson(RUN_MODES_KEY).then((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const entries = Object.entries(value).filter((entry): entry is [string, RunModes] => isRunModes(entry[1]));
      this.runModes.set(Object.fromEntries(entries));
    });
  }

  /** What the agent declares about permission and plan modes on this backend. */
  permissionConfig(backendId: string, provider: string): PermissionConfig {
    return this.links.link(backendId)?.status.get().providers.find((item) => item.id === provider)?.capabilities.permissionConfig;
  }

  rememberedRunModes(backendId: string, provider: string): RunModes | undefined {
    return this.runModes.get()[prefKey(backendId, provider)];
  }

  rememberRunModes(backendId: string, provider: string, modes: RunModes): void {
    const next = { ...this.runModes.get(), [prefKey(backendId, provider)]: modes };
    this.runModes.set(next);
    void this.kv.setJson(RUN_MODES_KEY, next);
  }

  models(backendId: string, provider: string): ProviderModelDescriptor[] {
    const live = this.live.get()[prefKey(backendId, provider)];
    if (live?.length) return live;
    return this.links.link(backendId)?.status.get().providers.find((item) => item.id === provider)?.models ?? [];
  }

  remembered(backendId: string, provider: string): ModelChoice | undefined {
    return this.prefs.get()[prefKey(backendId, provider)];
  }

  remember(backendId: string, provider: string, choice: ModelChoice): void {
    const next = { ...this.prefs.get(), [prefKey(backendId, provider)]: choice };
    this.prefs.set(next);
    void this.kv.setJson(PREFS_KEY, next);
  }

  /** Reads the live catalog; the provider list's models stay in use when it fails. */
  async refresh(backendId: string, provider: ProviderKind, workspacePath: string): Promise<void> {
    const api = this.links.link(backendId)?.api();
    if (!api) return;
    try {
      const response = await api.listProviderModels(provider, workspacePath);
      if (response.models.length) this.live.set((live) => ({ ...live, [prefKey(backendId, provider)]: response.models }));
    } catch {
      // Keep the last good catalog (API.md: a failed fetch keeps it).
    }
  }
}
