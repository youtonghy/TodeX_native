import type {
  PermissionMode,
  PromptAfterPlan,
  PromptReplan,
  PromptSkillRef,
  ProviderDescriptor,
  ProviderModelDescriptor,
  SkillCatalogDescriptor,
} from '@todex/protocol/v2';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { conversationKey } from './conversations';
import { createStore, type Store } from './store';

/**
 * Smart work mode (Claude Code, ported from `TodeX_desktop`'s `session/smartWorkMode.ts`):
 * a conversation plans first with one model, then, once the user approves the plan,
 * the backend switches it to implement with another model and auto-approved permissions
 * (the prompt's `afterPlan`, reported back as a `plan_handoff` provider notice).
 * One global configuration per device; per-conversation phase state lives locally on
 * this device (`smartWorkMode.conversations.v1`), never written for drafts or private
 * conversations.
 */

export type SmartPhase = 'plan' | 'execute';

export type SmartStage = { model: string; reasoningEffort: string | null };

export type SmartWorkModeConfig = {
  /** `skill`: name of a Claude Code skill attached to plan prompts; empty for none. */
  plan: SmartStage & { skill: string };
  /** Execution always runs with auto-approved permissions. */
  execute: SmartStage;
};

export type SmartConversationState = {
  phase: SmartPhase;
  /** Journal sequence at which `phase` was last set: a replayed `plan_handoff` at or below it never overrides a later manual choice. */
  phaseSequence: number;
};

export const SMART_WORK_MODE_PROVIDER = 'claude-code';
/** Execution permission mode; fixed, there is no per-config choice. */
export const SMART_EXECUTE_PERMISSION: PermissionMode = 'auto';

export const DEFAULT_SMART_WORK_MODE: SmartWorkModeConfig = {
  plan: { model: 'claude-fable-5-2', reasoningEffort: 'medium', skill: '' },
  execute: { model: 'claude-opus-5-5', reasoningEffort: 'medium' },
};

const CONFIG_KEY = 'smartWorkMode.v1';
const CONVERSATIONS_KEY = 'smartWorkMode.conversations.v1';

const isDraftTarget = (targetId: string) => targetId.startsWith('new:') || targetId.startsWith('draft:');

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
}

function normalizeStage(value: unknown, fallback: SmartStage): SmartStage {
  const record = asRecord(value);
  const model = text(record.model) || fallback.model;
  // An explicit null keeps the provider's own default effort.
  const reasoningEffort = record.reasoningEffort === null ? null : text(record.reasoningEffort) || fallback.reasoningEffort;
  return { model, reasoningEffort };
}

/** Reads a stored configuration; anything malformed falls back to the defaults. */
export function normalizeSmartWorkModeConfig(value: unknown): SmartWorkModeConfig {
  const record = asRecord(value);
  const plan = asRecord(record.plan);
  return {
    plan: { ...normalizeStage(plan, DEFAULT_SMART_WORK_MODE.plan), skill: text(plan.skill) },
    execute: normalizeStage(record.execute, DEFAULT_SMART_WORK_MODE.execute),
  };
}

function normalizeConversationMap(value: unknown): Record<string, SmartConversationState> {
  const record = asRecord(value);
  const entries: [string, SmartConversationState][] = [];
  for (const [key, item] of Object.entries(record)) {
    const raw = asRecord(item);
    if (raw.phase !== 'plan' && raw.phase !== 'execute') continue;
    const phaseSequence = typeof raw.phaseSequence === 'number' && Number.isFinite(raw.phaseSequence)
      ? Math.max(0, raw.phaseSequence)
      : 0;
    entries.push([key, { phase: raw.phase, phaseSequence }]);
  }
  return Object.fromEntries(entries);
}

/** Smart work mode needs Claude Code with Plan mode and the auto permission mode. */
export function smartWorkModeAvailable(
  provider: string | undefined,
  config: ProviderDescriptor['capabilities']['permissionConfig'] | undefined,
): boolean {
  return provider === SMART_WORK_MODE_PROVIDER && config?.supportsPlan === true && config.modes?.includes(SMART_EXECUTE_PERMISSION) === true;
}

/**
 * The stage's model and effort, checked against the provider's model list:
 * a model the list lacks falls back to the provider default, and an effort
 * the model does not support to its default. With no list, the stage is
 * used as configured.
 */
export function resolveSmartStage(stage: SmartStage, models: readonly ProviderModelDescriptor[]): SmartStage {
  if (models.length === 0) return stage;
  const descriptor = models.find((item) => item.id === stage.model)
    ?? models.find((item) => item.isDefault)
    ?? models[0];
  if (!descriptor) return stage;
  const efforts = descriptor.supportedReasoningEfforts ?? [];
  const reasoningEffort = stage.reasoningEffort && (efforts.length === 0 || efforts.includes(stage.reasoningEffort))
    ? stage.reasoningEffort
    : stage.reasoningEffort === null ? null : descriptor.defaultReasoningEffort ?? null;
  return { model: descriptor.id, reasoningEffort };
}

export type SmartPromptFields = {
  workMode: 'plan' | 'implement';
  model: string;
  reasoningEffort: string | null;
  /** Execute phase only; plan prompts keep the conversation's mode. */
  permissionMode?: PermissionMode;
  afterPlan?: PromptAfterPlan;
  /** Execute phase only: plan model Claude switches to if it enters Plan mode on its own (`supportsReplan`). */
  replan?: PromptReplan;
  /** The configured plan skill, when the catalog lists it. */
  skill?: PromptSkillRef;
  /** The configured plan skill name the catalog did not list. */
  missingSkill?: string;
};

/**
 * The phase a smart conversation's next prompt runs in: during execution, a
 * message that attaches the configured plan skill starts a new plan.
 */
export function smartPromptPhase(
  config: SmartWorkModeConfig,
  phase: SmartPhase,
  attachedSkills: readonly { name: string }[],
): SmartPhase {
  const planSkill = config.plan.skill;
  return phase === 'execute' && planSkill && attachedSkills.some((skill) => skill.name === planSkill) ? 'plan' : phase;
}

/**
 * Whether a `turn.completed` at `sequence` ends a one-shot smart run, sending
 * the conversation back to implement mode.
 */
export function smartRunFinished(
  entry: { mode?: string; smartPhase?: SmartPhase; smartPhaseSequence?: number },
  sequence: number,
  deferredHandoff: boolean,
): boolean {
  return entry.mode === 'smart' && entry.smartPhase === 'execute'
    && sequence > (entry.smartPhaseSequence ?? 0) && !deferredHandoff;
}

/** How a smart conversation's next prompt runs in `phase`. */
export function smartPromptFields(
  config: SmartWorkModeConfig,
  phase: SmartPhase,
  models: readonly ProviderModelDescriptor[],
  skills: readonly SkillCatalogDescriptor[] | undefined,
  supportsReplan = false,
): SmartPromptFields {
  const execute = resolveSmartStage(config.execute, models);
  const plan = resolveSmartStage(config.plan, models);
  if (phase === 'execute') {
    return {
      workMode: 'implement',
      ...execute,
      permissionMode: SMART_EXECUTE_PERMISSION,
      ...(supportsReplan ? { replan: { model: plan.model, reasoningEffort: plan.reasoningEffort } } : {}),
    };
  }
  const skillName = config.plan.skill;
  const skill = skillName
    ? skills?.find((item) => item.name === skillName && item.valid && item.active)
      ?? skills?.find((item) => item.name === skillName && item.valid)
    : undefined;
  return {
    workMode: 'plan',
    ...plan,
    afterPlan: { model: execute.model, reasoningEffort: execute.reasoningEffort, permissionMode: SMART_EXECUTE_PERMISSION },
    ...(skill ? { skill: { resourceId: skill.resourceId, name: skill.name } } : {}),
    ...(skillName && !skill ? { missingSkill: skillName } : {}),
  };
}

/** Appends a smart plan skill unless the prompt already attached that resource id. */
export function mergeSmartSkill(skills: PromptSkillRef[], smartSkill?: PromptSkillRef): PromptSkillRef[] {
  if (!smartSkill || skills.some((item) => item.resourceId === smartSkill.resourceId)) return skills;
  return [...skills, smartSkill];
}

/** Device-wide Smart work mode settings and per-conversation smart phase tracking. */
export class SmartWorkModeStore {
  readonly config: Store<SmartWorkModeConfig> = createStore<SmartWorkModeConfig>(DEFAULT_SMART_WORK_MODE);
  readonly hydrated: Store<boolean> = createStore(false);
  readonly conversations: Store<Record<string, SmartConversationState>> = createStore<Record<string, SmartConversationState>>({});

  private configChanged = false;
  private configSaves: Promise<void> = Promise.resolve();
  private conversationSaves: Promise<void> = Promise.resolve();
  private readonly changedConversations = new Set<string>();
  private readonly nonPersisted = new Set<string>();
  private readonly warnedSkills = new Set<string>();

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    const [savedConfig, savedConversations] = await Promise.all([
      this.kv.getJson(CONFIG_KEY).catch(() => null),
      this.kv.getJson(CONVERSATIONS_KEY).catch(() => null),
    ]);
    if (!this.configChanged && savedConfig != null) {
      this.config.set(normalizeSmartWorkModeConfig(savedConfig));
    }
    if (savedConversations != null) {
      const loaded = normalizeConversationMap(savedConversations);
      this.conversations.set((current) => {
        const merged: Record<string, SmartConversationState> = { ...loaded };
        for (const key of this.changedConversations) {
          if (key in current) merged[key] = current[key];
          else delete merged[key];
        }
        for (const [key, entry] of Object.entries(current)) {
          if (!(key in merged)) merged[key] = entry;
        }
        return merged;
      });
    }
    this.hydrated.set(true);
  }

  setConfig(value: SmartWorkModeConfig): void {
    const next = normalizeSmartWorkModeConfig(value);
    this.configChanged = true;
    this.config.set(next);
    // Serialize quick edits so the final configuration also wins on disk.
    this.configSaves = this.configSaves
      .then(() => this.kv.setJson(CONFIG_KEY, next))
      .catch((error: unknown) => {
        console.error('Failed to save the smart work mode configuration', error);
      });
  }

  phase(backendId: string, targetId: string): SmartPhase | null {
    return this.conversations.get()[conversationKey(backendId, targetId)]?.phase ?? null;
  }

  startPlan(backendId: string, targetId: string, sequence = 0, persist = true): void {
    const key = conversationKey(backendId, targetId);
    const shouldPersist = persist && !isDraftTarget(targetId);
    if (!shouldPersist) this.nonPersisted.add(key);
    else this.nonPersisted.delete(key);
    this.setEntry(key, { phase: 'plan', phaseSequence: Math.max(0, sequence) }, shouldPersist);
  }

  clearConversation(backendId: string, targetId: string): void {
    const key = conversationKey(backendId, targetId);
    const wasPersisted = !this.nonPersisted.has(key);
    this.nonPersisted.delete(key);
    this.changedConversations.add(key);
    if (!(key in this.conversations.get())) return;
    this.conversations.set((current) => {
      const { [key]: _removed, ...rest } = current;
      return rest;
    });
    if (wasPersisted) this.persistConversations();
  }

  adoptDraft(backendId: string, draftTargetId: string, conversationId: string, lastSequence = 0, ephemeral = false): void {
    const draftKey = conversationKey(backendId, draftTargetId);
    const draftEntry = this.conversations.get()[draftKey];
    if (!draftEntry) return;
    const nextKey = conversationKey(backendId, conversationId);
    this.nonPersisted.delete(draftKey);
    this.changedConversations.add(draftKey);
    this.changedConversations.add(nextKey);
    if (ephemeral) this.nonPersisted.add(nextKey);
    else this.nonPersisted.delete(nextKey);
    const draftWarnPrefix = `${backendId}\n${draftTargetId}\n`;
    for (const warningKey of [...this.warnedSkills]) {
      if (warningKey.startsWith(draftWarnPrefix)) {
        this.warnedSkills.add(`${backendId}\n${conversationId}\n${warningKey.slice(draftWarnPrefix.length)}`);
      }
    }
    this.conversations.set((current) => {
      const { [draftKey]: _removed, ...rest } = current;
      return {
        ...rest,
        [nextKey]: { phase: 'plan', phaseSequence: Math.max(draftEntry.phaseSequence, lastSequence) },
      };
    });
    if (!ephemeral) this.persistConversations();
  }

  forkConversation(backendId: string, sourceId: string, forkedId: string, forkedLastSequence = 0): void {
    const sourceKey = conversationKey(backendId, sourceId);
    if (!(sourceKey in this.conversations.get())) return;
    const forkedKey = conversationKey(backendId, forkedId);
    this.nonPersisted.delete(forkedKey);
    // A smart fork plans again; copied history up to the fork's last sequence
    // holds handoffs that must not move it on.
    this.setEntry(forkedKey, { phase: 'plan', phaseSequence: Math.max(0, forkedLastSequence) }, true);
  }

  applyPlanHandoff(backendId: string, conversationId: string, sequence: number, live: boolean, ephemeral = false): void {
    const key = conversationKey(backendId, conversationId);
    const current = this.conversations.get()[key];
    if (!current) return;
    if (!live && sequence <= current.phaseSequence) return;
    if (current.phase === 'execute' && current.phaseSequence >= sequence) return;
    const shouldPersist = !ephemeral && !this.nonPersisted.has(key);
    this.setEntry(key, { phase: 'execute', phaseSequence: Math.max(sequence, current.phaseSequence) }, shouldPersist);
  }

  /** Moves a smart conversation back to planning when Claude enters Plan mode on its own (`plan_reentered`). */
  applyPlanReentered(backendId: string, conversationId: string, sequence: number, live: boolean, ephemeral = false): void {
    const key = conversationKey(backendId, conversationId);
    const current = this.conversations.get()[key];
    if (!current) return;
    if (!live && sequence <= current.phaseSequence) return;
    if (current.phase === 'plan' && current.phaseSequence >= sequence) return;
    const shouldPersist = !ephemeral && !this.nonPersisted.has(key);
    this.setEntry(key, { phase: 'plan', phaseSequence: Math.max(sequence, current.phaseSequence) }, shouldPersist);
  }

  /** Ends the one-shot smart run on `turn.completed` unless the turn only deferred execution (`next_turn`). */
  completeExecution(backendId: string, conversationId: string, sequence: number, deferredHandoff: boolean): boolean {
    const key = conversationKey(backendId, conversationId);
    const current = this.conversations.get()[key];
    if (!current) return false;
    if (!smartRunFinished({ mode: 'smart', smartPhase: current.phase, smartPhaseSequence: current.phaseSequence }, sequence, deferredHandoff)) {
      return false;
    }
    this.clearConversation(backendId, conversationId);
    return true;
  }

  warnMissingSkillOnce(backendId: string, targetId: string, skill: string): boolean {
    const warningKey = `${backendId}\n${targetId}\n${skill}`;
    if (this.warnedSkills.has(warningKey)) return false;
    this.warnedSkills.add(warningKey);
    return true;
  }

  private setEntry(key: string, entry: SmartConversationState, persist: boolean): void {
    this.changedConversations.add(key);
    this.conversations.set((current) => ({ ...current, [key]: entry }));
    if (persist) this.persistConversations();
  }

  private persistConversations(): void {
    const snapshot = this.conversations.get();
    const persisted = Object.fromEntries(
      Object.entries(snapshot).filter(([key]) => !this.nonPersisted.has(key)),
    );
    this.conversationSaves = this.conversationSaves
      .then(() => this.kv.setJson(CONVERSATIONS_KEY, persisted))
      .catch((error: unknown) => {
        console.error('Failed to save smart work mode conversations', error);
      });
  }
}

export const smartWorkMode = new SmartWorkModeStore();
