import type { ProviderKind } from '@todex/protocol/v2';
import { activeSchedule, createScheduledConversation, defaultScheduleTime, scheduleTimeLeft, scheduleTimeProblem, supportsScheduledConversations } from './schedules';

const provider = (id: ProviderKind, capabilities: { backendQueue?: boolean; scheduledConversations?: boolean }, available = true) => ({
  id, available, capabilities: { backendQueue: capabilities.backendQueue === true, scheduledConversations: capabilities.scheduledConversations === true },
});

test('only available agents whose backend queue can wait for a time can be scheduled', () => {
  const providers = [
    provider('codex', { backendQueue: true, scheduledConversations: true }),
    provider('pi', { backendQueue: true }),
    provider('claude-code', { backendQueue: true, scheduledConversations: true }, false),
  ];
  expect(supportsScheduledConversations(providers, 'codex')).toBe(true);
  expect(supportsScheduledConversations(providers, 'pi')).toBe(false);
  expect(supportsScheduledConversations(providers, 'claude-code')).toBe(false);
  expect(supportsScheduledConversations(providers, undefined)).toBe(false);
});

test('times must be ahead and within 366 days; interrupted schedules hold nothing', () => {
  const now = Date.parse('2026-11-13T00:00:00Z');
  expect(scheduleTimeProblem(new Date(now - 1), now)).toBe('past');
  expect(scheduleTimeProblem(new Date(now + 60_000), now)).toBeNull();
  expect(scheduleTimeProblem(new Date(now + 367 * 86_400_000), now)).toBe('tooFar');
  expect(activeSchedule({ at: 'x', interrupted: true })).toBeUndefined();
  expect(activeSchedule(null)).toBeUndefined();
});

test('a scheduled conversation is created on the backend, then armed', async () => {
  const calls: unknown[] = [];
  const api = { createConversation: async (input: unknown) => { calls.push(input); return { schemaVersion: 3, id: 'c9', provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 0, createdAt: '', updatedAt: '' } as const; } };
  const request = async (type: string, payload: Record<string, unknown>) => { calls.push({ type, payload }); return { schedule: { at: payload.at } }; };
  const at = new Date('2030-05-06T07:08:00.000Z');
  const result = await createScheduledConversation(api, request, { provider: 'codex', workspace: '/w', at });
  expect(calls).toEqual([{ provider: 'codex', workspace: '/w' }, { type: 'conversation.schedule', payload: { conversationId: 'c9', at: at.toISOString() } }]);
  expect(result.manifest.schedule).toEqual({ at: at.toISOString() });
  await createScheduledConversation(api, request, { provider: 'codex', at });
  expect(calls[2]).toEqual({ provider: 'codex', scratchWorkspace: true });
});

test('time left reads in days, hours or minutes; the default is an hour ahead on the minute', () => {
  expect(scheduleTimeLeft(30_000)).toEqual({ key: 'schedule.dueSoon', params: {} });
  expect(scheduleTimeLeft(5 * 60_000)).toEqual({ key: 'schedule.leftMinutes', params: { minutes: 5 } });
  expect(scheduleTimeLeft(125 * 60_000)).toEqual({ key: 'schedule.leftHours', params: { hours: 2, minutes: 5 } });
  expect(scheduleTimeLeft((2 * 1440 + 180) * 60_000)).toEqual({ key: 'schedule.leftDays', params: { days: 2, hours: 3 } });
  const at = defaultScheduleTime(Date.parse('2026-11-13T10:20:33.500Z'));
  expect(at.toISOString()).toBe('2026-11-13T11:20:00.000Z');
});
