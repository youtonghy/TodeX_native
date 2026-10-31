import type { ProviderDescriptor, ProviderKind, ProviderModelDescriptor } from '@todex/protocol/v2';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import type { HistoryLinks } from './historyKeys';
import { createStore, type Store } from './store';

export type ModelChoice = { model: string; reasoningEffort: string };

const PREFS_KEY = 'chat.modelPrefs.v1';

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
 * Model catalogs per backend and agent, and the last model / effort chosen
 * for each (remembered per backend and agent, as on the desktop). The
 * catalog comes from the backend's provider list; the live one
 * (`/v2/providers/models`) replaces it once read.
 */
export class ModelCatalog {
  readonly prefs: Store<Record<string, ModelChoice>> = createStore<Record<string, ModelChoice>>({});
  readonly live: Store<Record<string, ProviderModelDescriptor[]>> = createStore<Record<string, ProviderModelDescriptor[]>>({});

  constructor(private readonly links: HistoryLinks, private readonly kv: KeyValueStore = keyValueStore) {}

  attach(): void {
    void this.kv.getJson(PREFS_KEY).then((value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const entries = Object.entries(value).filter((entry): entry is [string, ModelChoice] => isModelChoice(entry[1]));
      this.prefs.set(Object.fromEntries(entries));
    });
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
