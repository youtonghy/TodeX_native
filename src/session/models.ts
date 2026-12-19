import { normalizeReasoningEffort } from '@todex/protocol/todex';
import type { PermissionMode, ProviderCapabilities, ProviderDescriptor, ProviderKind, ProviderModelDescriptor, WorkMode } from '@todex/protocol/v2';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import type { ConversationItem } from './conversations';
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

/**
 * The agent a new conversation in `workspaceId` starts with: the open
 * conversation's, else the workspace's most recent one's, else the backend's
 * most recent one's, else the first available agent; null when none is
 * available (the desktop's `resolveCreateConversationAgent`). The draft can
 * still switch agent before its first send.
 */
export function newConversationAgent(input: {
  providers: readonly ProviderDescriptor[];
  conversations: readonly ConversationItem[];
  activeConversationId: string | null;
  workspaceId: string;
}): ProviderKind | null {
  const available = input.providers.filter((item) => item.available);
  const live = input.conversations.filter((item) => !item.manifest.archivedAt).sort((a, b) => b.updatedAt - a.updatedAt);
  const candidates = [
    input.conversations.find((item) => item.id === input.activeConversationId),
    ...live.filter((item) => item.workspaceId === input.workspaceId),
    ...live,
  ];
  for (const conversation of candidates) {
    const found = available.find((item) => item.id === conversation?.provider);
    if (found) return found.id;
  }
  return available[0]?.id ?? null;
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
 * The effort the model card shows: the chosen one, else the model's default,
 * else `medium` or the first it supports (the desktop's `displayedReasoningEffort`).
 */
export function displayedEffort(model: ProviderModelDescriptor | undefined, choice: ModelChoice): string | null {
  const efforts = model?.supportedReasoningEfforts ?? [];
  return choice.reasoningEffort || model?.defaultReasoningEffort || (efforts.includes('medium') ? 'medium' : efforts[0]) || null;
}

const EFFORT_LABELS: Record<string, string> = {
  none: 'off',
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
  ultra: 'ultra',
  ultracode: 'ultracode',
};

/** Short label of an effort, as on the desktop's model trigger (`reasoningEffortLabel`). */
export function effortLabel(effort: string): string {
  const normalized = normalizeReasoningEffort(effort);
  return normalized ? EFFORT_LABELS[normalized] ?? normalized : effort;
}

// Pretty labels for vendor-style families (the desktop's FAMILY_LABELS);
// anything unknown is capitalized.
const FAMILY_LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  cerebras: 'Cerebras',
  claude: 'Claude',
  deepseek: 'DeepSeek',
  gemini: 'Gemini',
  glm: 'GLM',
  google: 'Google',
  gpt: 'GPT',
  grok: 'Grok',
  groq: 'Groq',
  kimi: 'Kimi',
  meta: 'Meta',
  minimax: 'MiniMax',
  mistral: 'Mistral',
  moonshot: 'Moonshot',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  qwen: 'Qwen',
  swe: 'SWE',
  xai: 'xAI',
  zai: 'Z.ai',
  zhipu: 'Zhipu',
};

export function familyLabel(family: string): string {
  return FAMILY_LABELS[family] ?? family.charAt(0).toUpperCase() + family.slice(1);
}

export const modelFamily = (model: ProviderModelDescriptor | undefined) => model?.family?.trim().toLowerCase() || null;

export type ModelFamily = { family: string; models: ProviderModelDescriptor[] };

/**
 * Models without a family, and the rest grouped by family in catalog order
 * (the desktop model picker's two panes).
 */
export function groupModels(models: readonly ProviderModelDescriptor[]): { ungrouped: ProviderModelDescriptor[]; families: ModelFamily[] } {
  const ungrouped: ProviderModelDescriptor[] = [];
  const groups = new Map<string, ProviderModelDescriptor[]>();
  for (const model of models) {
    const family = modelFamily(model);
    if (!family) ungrouped.push(model);
    else groups.set(family, [...groups.get(family) ?? [], model]);
  }
  return { ungrouped, families: [...groups].map(([family, items]) => ({ family, models: items })) };
}

/**
 * Model catalogs per backend and agent, and the last model / effort and run
 * modes chosen for each (remembered per backend and agent, as on the desktop). The
 * catalog comes from the backend's provider list; the live one
 * (`/v2/providers/models`) replaces it once read.
 */
/** Live model catalog memory TTL (aligns with backend 60 s catalog cache). */
const MODEL_CATALOG_TTL_MS = 60_000;

export class ModelCatalog {
  readonly prefs: Store<Record<string, ModelChoice>> = createStore<Record<string, ModelChoice>>({});
  readonly live: Store<Record<string, ProviderModelDescriptor[]>> = createStore<Record<string, ProviderModelDescriptor[]>>({});
  readonly runModes: Store<Record<string, RunModes>> = createStore<Record<string, RunModes>>({});
  private readonly fetchedAt = new Map<string, number>();
  private readonly inflight = new Map<string, Promise<void>>();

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

  /** Clears the cached live model list so the next refresh reads updated models after account changes. */
  invalidate(backendId: string, provider: string): void {
    const key = prefKey(backendId, provider);
    for (const scopeKey of [...this.fetchedAt.keys()]) {
      if (scopeKey.startsWith(`${key}\u0000`)) this.fetchedAt.delete(scopeKey);
    }
    if (!(key in this.live.get())) return;
    this.live.set((live) => {
      const next = { ...live };
      delete next[key];
      return next;
    });
  }

  /** Reads the live catalog (deduped & cached per scope for 60 s); the provider list's models stay in use when it fails. */
  refresh(backendId: string, provider: ProviderKind, workspacePath: string, options: { force?: boolean } = {}): Promise<void> {
    const api = this.links.link(backendId)?.api();
    if (!api) return Promise.resolve();
    const key = prefKey(backendId, provider);
    const scopeKey = `${key}\u0000${workspacePath}`;
    const running = this.inflight.get(scopeKey);
    if (running) return running;
    const last = this.fetchedAt.get(scopeKey) ?? 0;
    if (!options.force && last > 0 && Date.now() - last < MODEL_CATALOG_TTL_MS && (this.live.get()[key]?.length ?? 0) > 0) {
      return Promise.resolve();
    }
    const run = (async () => {
      try {
        const response = await api.listProviderModels(provider, workspacePath);
        if (response.models.length) {
          this.live.set((live) => ({ ...live, [key]: response.models }));
          this.fetchedAt.set(scopeKey, Date.now());
        }
      } catch {
        // Keep the last good catalog (API.md: a failed fetch keeps it).
      }
    })().finally(() => {
      if (this.inflight.get(scopeKey) === run) this.inflight.delete(scopeKey);
    });
    this.inflight.set(scopeKey, run);
    return run;
  }
}
