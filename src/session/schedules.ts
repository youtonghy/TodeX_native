import { conversationScheduleFrame } from '@todex/protocol/conversationCommands';
import { parseConversationSchedule, type ConversationManifest, type ConversationSchedule, type ProviderCapabilities, type ProviderDescriptor, type ProviderKind, type V2ApiClient } from '@todex/protocol/v2';

/** What scheduling reads of an agent's descriptor. */
export type SchedulableProvider = Pick<ProviderDescriptor, 'id' | 'available'> & { capabilities: Pick<ProviderCapabilities, 'backendQueue' | 'scheduledConversations'> };

// Scheduled conversations, ported from the desktop's `createScheduledConversation`,
// `scheduleConversation` and `sendScheduledNow` (`useTodeXSession`): the
// backend holds the conversation's follow-up queue until the set time, and
// messages sent meanwhile are queued (`conversation.queue.add`), not prompted.

/** The backend can hold this agent's queue until a set time (the desktop's `providerSupportsScheduledConversations`). */
export function supportsScheduledConversations(providers: readonly SchedulableProvider[], provider: string | undefined): boolean {
  const descriptor = providers.find((item) => item.id === provider);
  return Boolean(descriptor?.available && descriptor.capabilities.backendQueue && descriptor.capabilities.scheduledConversations);
}

/** A schedule still holding messages: set and not lost to a backend restart (the desktop's `activeConversationSchedule`). */
export function activeSchedule(schedule: ConversationSchedule | null | undefined): ConversationSchedule | undefined {
  return schedule && !schedule.interrupted ? schedule : undefined;
}

/** The backend accepts a time in the future and at most 366 days ahead (API.md, `conversation.schedule`). */
export const MAX_SCHEDULE_DAYS = 366;

export function scheduleTimeProblem(at: Date, now: number = Date.now()): 'past' | 'tooFar' | null {
  const time = at.getTime();
  if (!Number.isFinite(time) || time <= now) return 'past';
  if (time - now > MAX_SCHEDULE_DAYS * 24 * 60 * 60 * 1000) return 'tooFar';
  return null;
}

export type ScheduleRequest = (type: string, payload: Record<string, unknown>) => Promise<Record<string, unknown>>;

/** Sets (`at`) or cancels (`null`) a conversation's schedule; the backend's answer, parsed. */
export async function setConversationSchedule(request: ScheduleRequest, conversationId: string, at: Date | null): Promise<ConversationSchedule | null> {
  const frame = conversationScheduleFrame(conversationId, at ? at.toISOString() : null);
  const result = await request(frame.type, frame.payload);
  return parseConversationSchedule(result.schedule) ?? null;
}

/**
 * Creates a conversation and arms its schedule right away: a schedule needs
 * a conversation on the backend, so unlike a draft it exists before its
 * first message. `workspace` is the workspace path, or undefined for "None".
 */
export async function createScheduledConversation(
  api: Pick<V2ApiClient, 'createConversation'>,
  request: ScheduleRequest,
  options: { provider: ProviderKind; workspace?: string; at: Date },
): Promise<{ manifest: ConversationManifest; schedule: ConversationSchedule | null }> {
  const manifest = await api.createConversation(options.workspace
    ? { provider: options.provider, workspace: options.workspace }
    : { provider: options.provider, scratchWorkspace: true });
  const schedule = await setConversationSchedule(request, manifest.id, options.at);
  return { manifest: { ...manifest, ...(schedule ? { schedule } : {}) }, schedule };
}
