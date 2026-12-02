import { ConnectionError, isConflictError } from '@todex/protocol/connectionError';
import {
  AGENT_PRESET_LIMITS,
  agentPresetsStoreAvatars,
  type AgentCallingSettings,
  type AgentPreset,
  type AgentPresetInput,
  type ProviderDescriptor,
  type ProviderKind,
  type V2ApiClient,
} from '@todex/protocol/v2';
import { createStore, type Store } from './store';

/**
 * Agent presets of one backend (ported from TodeX_desktop's
 * `components/agentPresets/AgentPresetsSettings.tsx` and
 * `AgentPresetEditor.tsx`; TodeX_backend `docs/API.md`, Agent 预设): the list,
 * create, update with the revision echoed back (a stale one reloads the list
 * and throws `StaleAgentPresetError`), delete. A 404 on the list means the
 * backend predates presets (`presets: null`).
 */

export type AgentPresetsApi = Pick<V2ApiClient, 'listAgentPresets' | 'createAgentPreset' | 'updateAgentPreset' | 'deleteAgentPreset' | 'getAgentCalling'>;

export type AgentPresetsState = {
  /** `undefined` while loading, `null` when the backend predates presets. */
  presets: AgentPreset[] | null | undefined;
  /** Why the last read failed, when it did. */
  loadError: string | null;
  /** Agent Calling's settings, for the scope warnings; `null` when unknown (an old backend or a failed read). */
  calling: AgentCallingSettings | null | undefined;
};

/** An update refused for a stale revision; the list has been read again. */
export class StaleAgentPresetError extends Error {
  constructor() {
    super('stale agent preset revision');
    this.name = 'StaleAgentPresetError';
  }
}

/** The backend is not connected, so nothing was sent. */
export class AgentPresetsOfflineError extends Error {
  constructor() {
    super('backend not connected');
    this.name = 'AgentPresetsOfflineError';
  }
}

const isNotFound = (error: unknown) => error instanceof ConnectionError && error.httpStatus === 404;

/** The message a failed request shows, when it has one worth showing. */
export function agentPresetErrorMessage(error: unknown): string | undefined {
  if (error instanceof ConnectionError) return error.userMessage || error.message || undefined;
  if (error instanceof AgentPresetsOfflineError || error instanceof StaleAgentPresetError) return undefined;
  return error instanceof Error && error.message ? error.message : undefined;
}

export class AgentPresets {
  readonly state: Store<AgentPresetsState> = createStore<AgentPresetsState>({ presets: undefined, loadError: null, calling: undefined });
  /** Bumped by every read and write, so a read that a write overtook is dropped. */
  private generation = 0;

  constructor(private readonly api: () => AgentPresetsApi | null) {}

  private client(): AgentPresetsApi {
    const api = this.api();
    if (!api) throw new AgentPresetsOfflineError();
    return api;
  }

  /** Reads the presets and Agent Calling's settings. */
  async refresh(): Promise<void> {
    const api = this.api();
    if (!api) return;
    const generation = ++this.generation;
    const calling = api.getAgentCalling().then(
      (settings): AgentCallingSettings | null => settings,
      (): null => null,
    );
    try {
      const { presets } = await api.listAgentPresets();
      if (generation === this.generation) this.state.set((state) => ({ ...state, presets, loadError: null }));
    } catch (error) {
      if (generation !== this.generation) return;
      if (isNotFound(error)) this.state.set((state) => ({ ...state, presets: null, loadError: null }));
      else this.state.set((state) => ({ ...state, loadError: agentPresetErrorMessage(error) ?? '' }));
    }
    const settings = await calling;
    this.state.set((state) => ({ ...state, calling: settings }));
  }

  async create(input: AgentPresetInput): Promise<AgentPreset> {
    const api = this.client();
    this.generation++;
    const created = await api.createAgentPreset(input);
    this.state.set((state) => ({ ...state, presets: [...(state.presets ?? []).filter((item) => item.id !== created.id), created] }));
    return created;
  }

  /** Saves `input` over the preset at the revision last read; a conflict reloads so saving again carries the latest one. */
  async update(id: string, input: AgentPresetInput): Promise<AgentPreset> {
    const api = this.client();
    const revision = this.state.get().presets?.find((item) => item.id === id)?.revision ?? 0;
    this.generation++;
    try {
      const updated = await api.updateAgentPreset(id, revision, input);
      this.state.set((state) => ({ ...state, presets: (state.presets ?? []).map((item) => (item.id === id ? updated : item)) }));
      return updated;
    } catch (error) {
      if (!isConflictError(error)) throw error;
      await this.refresh();
      throw new StaleAgentPresetError();
    }
  }

  async remove(id: string): Promise<void> {
    const api = this.client();
    this.generation++;
    await api.deleteAgentPreset(id);
    this.state.set((state) => ({ ...state, presets: (state.presets ?? []).filter((item) => item.id !== id) }));
  }
}

const registry = new Map<string, AgentPresets>();

/** The presets of `backendId`, shared by the list and its editor screens. */
export function agentPresetsFor(backendId: string, api: () => AgentPresetsApi | null): AgentPresets {
  let presets = registry.get(backendId);
  if (!presets) {
    presets = new AgentPresets(api);
    registry.set(backendId, presets);
  }
  return presets;
}

export type PresetNameError = 'agentPresets.nameRequired' | 'agentPresets.nameTooLong' | 'agentPresets.nameTaken';

/** The desktop editor's name check: required, at most 80 characters, unique without case. */
export function presetNameError(name: string, presets: readonly AgentPreset[], selfId: string | undefined): PresetNameError | null {
  const trimmed = name.trim();
  if (!trimmed) return 'agentPresets.nameRequired';
  if (trimmed.length > AGENT_PRESET_LIMITS.nameMaxChars) return 'agentPresets.nameTooLong';
  const lower = trimmed.toLowerCase();
  if (presets.some((item) => item.id !== selfId && item.name.trim().toLowerCase() === lower)) return 'agentPresets.nameTaken';
  return null;
}

const encoder = new TextEncoder();

export function systemPromptTooLong(text: string): boolean {
  return encoder.encode(text).length > AGENT_PRESET_LIMITS.systemPromptMaxBytes;
}

export type PresetForm = {
  name: string;
  description: string;
  systemPrompt: string;
  agent: ProviderKind | null;
  model: string | null;
  reasoningEffort: string | null;
};

/**
 * The request body for `form`: a model only with an agent, an effort only
 * with a model. The phone does not edit avatars, so an edit sends the stored
 * one back unchanged (a backend that stores them always lists the key; one
 * that does not refuses it), and a new preset sends none.
 */
export function presetInput(form: PresetForm, existing: AgentPreset | undefined): AgentPresetInput {
  const model = form.agent ? form.model : null;
  return {
    name: form.name.trim(),
    description: form.description.trim(),
    systemPrompt: form.systemPrompt,
    agent: form.agent,
    model,
    reasoningEffort: model ? form.reasoningEffort : null,
    ...(existing && 'avatar' in existing ? { avatar: existing.avatar ?? null } : {}),
  };
}

/** Whether the backend stores avatars; unknown (`null`) while it lists no preset. */
export function storesAvatars(presets: AgentPreset[] | null | undefined): boolean | null {
  return presets ? agentPresetsStoreAvatars(presets) : null;
}

export type AgentPresetWarning = 'agentPresets.agentUnavailable' | 'agentPresets.agentOutOfScope' | 'agentPresets.modelOutOfScope';

/** Why a preset's locked agent or model would not run now, or null (the desktop's `agentPresetWarning`). */
export function agentPresetWarning(
  preset: Pick<AgentPreset, 'agent' | 'model'>,
  providers: readonly Pick<ProviderDescriptor, 'id' | 'available'>[],
  calling: Pick<AgentCallingSettings, 'scope'> | null | undefined,
): AgentPresetWarning | null {
  if (!preset.agent) return null;
  if (!providers.find((item) => item.id === preset.agent)?.available) return 'agentPresets.agentUnavailable';
  if (!calling) return null;
  const { agents, models } = calling.scope;
  if (agents !== null && !agents.includes(preset.agent)) return 'agentPresets.agentOutOfScope';
  const allowed = models[preset.agent];
  if (preset.model && allowed && !allowed.includes(preset.model)) return 'agentPresets.modelOutOfScope';
  return null;
}

function hash(text: string): number {
  let value = 2166136261;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

const numberField = (record: Record<string, unknown>, key: string, min: number, max: number): number | null => {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : null;
};

/**
 * The colour a preset's avatar is drawn in: the stored recipe's hue and
 * saturation, else the ones the desktop derives from its id
 * (`session/agentPresetAvatar.ts`'s `generatedPresetAvatar`). The phone draws
 * a tinted badge, not the desktop's animated avatar.
 */
export function presetAvatarTint(preset: Pick<AgentPreset, 'id' | 'avatar'>): { hue: number; saturation: number } {
  const value = hash(preset.id);
  const generated = { hue: (value >>> 4) % 360, saturation: 48 + ((value >>> 12) % 37) };
  const stored = preset.avatar;
  if (!stored) return generated;
  return {
    hue: numberField(stored, 'hue', 0, 360) ?? generated.hue,
    saturation: numberField(stored, 'saturation', 0, 100) ?? generated.saturation,
  };
}
