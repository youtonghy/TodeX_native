import type { PermissionMode, ProviderDescriptor, ProviderKind, ProviderModelDescriptor } from '@todex/protocol/v2';
import type { ConversationItem } from './conversations';
import type { KanbanTask } from './kanbanTasks';
import type { ModelChoice, RunModes } from './models';
import { createStore, type Store } from './store';

export type ScheduleWorkMode = 'plan' | 'implement' | 'smart';

export type ScheduleAgentConfig = {
  provider: ProviderKind;
  providerProfile?: string;
  model?: string;
  reasoningEffort?: string | null;
  permissionMode?: PermissionMode;
  mode: ScheduleWorkMode;
};

export type ScheduleConfigConversationLike = {
  id: string;
  workspaceId: string;
  backendId?: string | null;
  archived?: boolean;
  ephemeral?: boolean;
  provider?: ProviderKind | string;
  providerProfile?: string;
  model?: string;
  reasoningEffort?: string | null;
  permissionMode?: PermissionMode;
  mode?: ScheduleWorkMode;
  updatedAt: number;
};

export type ScheduleConfigPreferenceLike = {
  lastModel?: string;
  reasoningByModel: Record<string, string | null>;
  lastPermissionMode?: PermissionMode;
  lastWorkMode?: 'plan' | 'implement';
};

export function schedulePreferenceFromCatalog(
  choice: ModelChoice | undefined,
  modes: RunModes | undefined,
): ScheduleConfigPreferenceLike | undefined {
  if (!choice && !modes) return undefined;
  return {
    ...(choice?.model ? { lastModel: choice.model } : {}),
    reasoningByModel: choice?.model ? { [choice.model]: choice.reasoningEffort || null } : {},
    ...(modes?.permissionMode ? { lastPermissionMode: modes.permissionMode } : {}),
    ...(modes?.workMode ? { lastWorkMode: modes.workMode } : {}),
  };
}

function supportsScheduledSmartMode(
  provider: string,
  config: ProviderDescriptor['capabilities']['permissionConfig'] | undefined,
): boolean {
  return provider === 'claude-code' && config?.supportsPlan === true && config?.modes?.includes('auto') === true;
}

/**
 * Resolves the default Agent and model capabilities for scheduling a waiting
 * task on `backendConnectionId` (ported from desktop's `session/scheduleConfig.ts`).
 *
 * Priority for the agent:
 * 1. The active conversation (when on this backend and its provider supports schedules)
 * 2. The most recently updated conversation in the task's workspace on this backend
 * 3. The most recently updated conversation on this backend
 * 4. The first available provider on this backend supporting schedules
 */
export function resolveScheduleAgentConfig(input: {
  backendConnectionId: string;
  workspaceId?: string;
  providerOverride?: ProviderKind;
  providers: readonly ProviderDescriptor[];
  conversations: readonly ScheduleConfigConversationLike[];
  activeConversationId?: string | null;
  workspaceBackendOf?: (workspaceId: string) => string | null | undefined;
  modelsOf?: (provider: ProviderKind) => readonly ProviderModelDescriptor[] | undefined;
  preferenceOf?: (provider: ProviderKind) => ScheduleConfigPreferenceLike | undefined;
}): ScheduleAgentConfig | null {
  const pool = input.providers.filter(
    (item) => item.available && item.capabilities.scheduledConversations === true,
  );
  if (pool.length === 0) return null;

  const findDescriptor = (provider: string | undefined) => (
    provider ? pool.find((item) => item.id === provider) : undefined
  );
  const overrideDescriptor = input.providerOverride ? findDescriptor(input.providerOverride) : undefined;
  if (input.providerOverride && !overrideDescriptor) return null;

  const backendOf = (conv: ScheduleConfigConversationLike) => (
    conv.backendId ?? input.workspaceBackendOf?.(conv.workspaceId) ?? input.backendConnectionId
  );
  const inBackend = (conv: ScheduleConfigConversationLike | undefined): conv is ScheduleConfigConversationLike => (
    Boolean(conv && !conv.archived && !conv.ephemeral && backendOf(conv) === input.backendConnectionId)
  );

  const active = input.activeConversationId
    ? input.conversations.find((item) => item.id === input.activeConversationId)
    : undefined;
  const activeDescriptor = !overrideDescriptor && inBackend(active) ? findDescriptor(active.provider) : undefined;

  let picked = overrideDescriptor
    ? { descriptor: overrideDescriptor, fromActive: undefined }
    : activeDescriptor
      ? { descriptor: activeDescriptor, fromActive: active }
      : undefined;
  if (!picked) {
    const byRecent = input.conversations
      .filter((item) => inBackend(item))
      .sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id));
    const scoped = input.workspaceId
      ? [
          ...byRecent.filter((item) => item.workspaceId === input.workspaceId),
          ...byRecent.filter((item) => item.workspaceId !== input.workspaceId),
        ]
      : byRecent;
    for (const candidate of scoped) {
      const descriptor = findDescriptor(candidate.provider);
      if (descriptor) {
        picked = { descriptor, fromActive: undefined };
        break;
      }
    }
  }
  const descriptor = picked?.descriptor ?? pool[0];
  const fromActive = picked?.fromActive;
  const provider = descriptor.id;
  const providerProfile = (
    fromActive?.providerProfile && descriptor.profiles.includes(fromActive.providerProfile)
      ? fromActive.providerProfile
      : descriptor.profiles[0]
  );

  const pref = input.preferenceOf?.(provider);
  const models = input.modelsOf?.(provider) ?? descriptor.models ?? [];
  const requestedModel = fromActive?.model?.trim() || undefined;
  const modelDescriptor = (
    (requestedModel ? models.find((item) => item.id === requestedModel) : undefined)
    ?? (pref?.lastModel ? models.find((item) => item.id === pref.lastModel) : undefined)
    ?? models.find((item) => item.isDefault)
    ?? models[0]
    ?? null
  );
  const model = modelDescriptor?.id ?? requestedModel ?? pref?.lastModel ?? undefined;

  let reasoningEffort: string | null = null;
  if (modelDescriptor) {
    const supported = modelDescriptor.supportedReasoningEfforts;
    if (supported.length > 0) {
      const candidates = [
        fromActive?.reasoningEffort,
        pref?.reasoningByModel[modelDescriptor.id],
        modelDescriptor.defaultReasoningEffort,
      ];
      reasoningEffort = candidates.find((candidate): candidate is string => (
        typeof candidate === 'string' && supported.includes(candidate)
      )) ?? (supported.includes('medium') ? 'medium' : supported[0] ?? null);
    }
  } else {
    reasoningEffort = fromActive?.reasoningEffort ?? (model ? pref?.reasoningByModel[model] : undefined) ?? null;
  }

  const permConfig = descriptor.capabilities.permissionConfig;
  const allowedPermission = (value: PermissionMode | undefined): PermissionMode | undefined => (
    value && permConfig?.modes?.includes(value) ? value : undefined
  );
  const permissionMode = (
    allowedPermission(fromActive?.permissionMode)
    ?? allowedPermission(pref?.lastPermissionMode)
    ?? allowedPermission(permConfig?.defaultMode)
    ?? permConfig?.modes?.[0]
  );

  let mode: ScheduleWorkMode = 'implement';
  if (fromActive?.mode === 'smart' && supportsScheduledSmartMode(provider, permConfig)) {
    mode = 'smart';
  } else if (fromActive?.mode === 'plan' && permConfig?.supportsPlan) {
    mode = 'plan';
  } else if (!fromActive?.mode && pref?.lastWorkMode === 'plan' && permConfig?.supportsPlan) {
    mode = 'plan';
  }

  return {
    provider,
    ...(providerProfile ? { providerProfile } : {}),
    ...(model ? { model } : {}),
    reasoningEffort,
    ...(permissionMode ? { permissionMode } : {}),
    mode,
  };
}

/** Converts a native `ConversationItem` into `ScheduleConfigConversationLike`. */
export function conversationForScheduleConfig(item: ConversationItem): ScheduleConfigConversationLike {
  return {
    id: item.id,
    workspaceId: item.workspaceId,
    backendId: item.backendId,
    archived: Boolean(item.manifest.archivedAt),
    ephemeral: item.ephemeral,
    provider: item.provider,
    updatedAt: item.updatedAt,
  };
}

/** Local schedule draft saved for a waiting Plan task before any remote conversation is created. */
export type TaskScheduleDraft = {
  config: ScheduleAgentConfig;
  prompt: string;
  updatedAt: number;
};

/**
 * Memory-only per-task schedule configuration and prompt drafts, so editing a
 * waiting task's details keeps it as a local draft without creating an empty
 * conversation on the backend.
 */
export class TaskScheduleDraftStore {
  readonly byBackend: Store<Record<string, Record<string, TaskScheduleDraft>>> = createStore<Record<string, Record<string, TaskScheduleDraft>>>({});

  get(backendId: string, taskId: string): TaskScheduleDraft | undefined {
    return this.byBackend.get()[backendId]?.[taskId];
  }

  forBackend(backendId: string): Record<string, TaskScheduleDraft> {
    return this.byBackend.get()[backendId] ?? {};
  }

  set(backendId: string, taskId: string, draft: Omit<TaskScheduleDraft, 'updatedAt'>): void {
    const nextDraft: TaskScheduleDraft = { ...draft, updatedAt: Date.now() };
    this.byBackend.set((all) => ({
      ...all,
      [backendId]: { ...(all[backendId] ?? {}), [taskId]: nextDraft },
    }));
  }

  clear(backendId: string, taskId: string): void {
    this.byBackend.set((all) => {
      const current = all[backendId];
      if (!current || !(taskId in current)) return all;
      const { [taskId]: _removed, ...rest } = current;
      if (Object.keys(rest).length === 0) {
        const { [backendId]: _dropped, ...otherBackends } = all;
        return otherBackends;
      }
      return { ...all, [backendId]: rest };
    });
  }

  clearBackend(backendId: string): void {
    this.byBackend.set((all) => {
      if (!(backendId in all)) return all;
      const { [backendId]: _removed, ...rest } = all;
      return rest;
    });
  }

  /** Drops drafts for deleted tasks or tasks that already started/linked a conversation. */
  prune(backendId: string, tasks: readonly KanbanTask[]): void {
    const current = this.byBackend.get()[backendId];
    if (!current) return;
    const taskById = new Map(tasks.map((task) => [task.id, task]));
    let changed = false;
    const next: Record<string, TaskScheduleDraft> = {};
    for (const [taskId, draft] of Object.entries(current)) {
      const task = taskById.get(taskId);
      const hasConversations = Boolean(task?.conversationId || task?.conversationIds?.length);
      if (!task || task.deletedAt || hasConversations || task.schedule?.status === 'pending') {
        changed = true;
        continue;
      }
      next[taskId] = draft;
    }
    if (!changed) return;
    this.byBackend.set((all) => {
      if (Object.keys(next).length === 0) {
        const { [backendId]: _removed, ...rest } = all;
        return rest;
      }
      return { ...all, [backendId]: next };
    });
  }
}

export const taskScheduleDrafts = new TaskScheduleDraftStore();
