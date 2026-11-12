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

const MINUTE = 60_000;

/** "2 days 3 hours" style time left, as message keys (the desktop's `useScheduleTimeLeft`); under a minute is "sending soon". */
export function scheduleTimeLeft(ms: number): { key: 'schedule.dueSoon' | 'schedule.leftDays' | 'schedule.leftHours' | 'schedule.leftMinutes'; params: Record<string, number> } {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 1) return { key: 'schedule.dueSoon', params: {} };
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return { key: 'schedule.leftDays', params: { days, hours } };
  if (hours > 0) return { key: 'schedule.leftHours', params: { hours, minutes: minutes % 60 } };
  return { key: 'schedule.leftMinutes', params: { minutes } };
}

const pad = (value: number) => String(value).padStart(2, '0');

/** `YYYY-MM-DD HH:MM` in the device's time (Hermes builds differ in `toLocaleString` options). */
export function formatScheduleTime(at: Date): string {
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** The default time of a new schedule: an hour from now, on the minute (the desktop's default). */
export function defaultScheduleTime(now: number = Date.now()): Date {
  const at = new Date(now + 60 * MINUTE);
  at.setSeconds(0, 0);
  return at;
}
