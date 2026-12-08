import type { ConversationManifest, ConversationSchedule, ProviderDescriptor } from '@todex/protocol/v2';
import {
  ARRANGE_DAYS,
  arrangeAuto,
  arrangeDurationKey,
  ArrangeDurations,
  arrangeEntries,
  arrangeInstant,
  arrangeMinutesOf,
  ArrangeScheduler,
  arrangeWeek,
  DAY_MINUTES,
  formatArrangeDuration,
  formatArrangeSlot,
  layoutArrangeDay,
  pickSchedulableAgent,
  snapArrangeMinutes,
  type ArrangeOpenSession,
} from './arrange';
import { ProtocolCommandError } from './commands';
import { NONE_WORKSPACE_ID, type ConversationItem } from './conversations';
import type { KanbanTask } from './kanbanTasks';
import { createStore } from './store';

function memoryKv(initial: Record<string, unknown> = {}) {
  const saved = new Map<string, unknown>(Object.entries(initial));
  return {
    saved,
    kv: {
      getJson: async (key: string) => saved.get(key) ?? null,
      setJson: async (key: string, value: unknown) => { saved.set(key, value); },
      remove: async () => undefined,
    },
  };
}

function makeTask(overrides: Partial<KanbanTask> = {}): KanbanTask {
  return {
    id: 'task-1',
    workspaceId: 'ws-1',
    title: 'Ship Arrange page',
    status: 'planned',
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides,
  };
}

function makeManifest(id: string, schedule?: ConversationSchedule, extra: Partial<ConversationManifest> = {}): ConversationManifest {
  return {
    schemaVersion: 2,
    id,
    ownerId: 'owner-1',
    title: 'Conv ' + id,
    workspace: '/tmp/ws-1',
    provider: 'codex',
    status: 'idle',
    lastSequence: 1,
    createdAt: '2026-12-08T00:00:00.000Z',
    updatedAt: '2026-12-08T00:00:00.000Z',
    ...(schedule !== undefined ? { schedule } : {}),
    ...extra,
  };
}

function makeConversation(id: string, schedule?: ConversationSchedule, extra: Partial<ConversationItem> = {}): ConversationItem {
  return {
    backendId: 'b1',
    id,
    workspaceId: 'ws-1',
    title: 'Conv ' + id,
    provider: 'codex',
    status: 'idle',
    lastSequence: 1,
    createdAt: 1000,
    updatedAt: 1000,
    legacyPlaintext: false,
    ephemeral: false,
    manifest: makeManifest(id, schedule),
    ...extra,
  };
}

function makeProvider(id: ProviderDescriptor['id'], scheduledConversations = true): ProviderDescriptor {
  return {
    id,
    displayName: id,
    available: true,
    profiles: [],
    models: [{ id: 'default-model', displayName: 'Default', description: '', isDefault: true, supportedReasoningEfforts: ['medium'], defaultReasoningEffort: 'medium' }],
    capabilities: {
      nativeResume: true,
      cancel: true,
      permissions: true,
      toolEvents: true,
      nativeSkills: true,
      nativeMcp: false,
      managedMcp: false,
      modelSelection: true,
      backendQueue: true,
      scheduledConversations,
      permissionConfig: { modes: ['ask', 'auto'], defaultMode: 'auto', supportsPlan: true },
    },
  };
}

test('arrangeWeek, arrangeInstant, arrangeMinutesOf handle offsets and boundaries cleanly', () => {
  const zone = { offsetMinutes: 480 }; // UTC+8
  // 2026-12-08T23:40:00+08:00 == 2026-12-08T15:40:00.000Z
  const now = Date.parse('2026-12-08T15:40:00.000Z');
  const week = arrangeWeek(zone, 'zh-CN', now);
  expect(week.days).toHaveLength(ARRANGE_DAYS);
  expect(week.days[0]).toEqual({ name: '周二', date: 8 });
  expect(week.days[1]).toEqual({ name: '周三', date: 9 });
  expect(week.now).toBe(23 * 60 + 40);
  expect(week.earliest).toBe(24 * 60); // 23:42 rounded up to 30m step -> day 1 00:00

  const negativeZone = { offsetMinutes: -300 }; // UTC-5
  const enWeek = arrangeWeek(negativeZone, 'en', Date.parse('2026-12-09T03:10:00.000Z')); // 22:10 Tue Dec 8 in UTC-5
  expect(enWeek.days[0]).toEqual({ name: 'Tue', date: 8 });

  const iso = arrangeInstant(week, DAY_MINUTES + 9 * 60 + 30);
  expect(iso).toBe('2026-12-09T01:30:00.000Z');
  expect(arrangeMinutesOf(week, iso)).toBe(DAY_MINUTES + 9 * 60 + 30);
  // 2026-12-07T15:00Z is 2026-12-07T23:00+08:00 (before day 0 midnight in UTC+8)
  expect(arrangeMinutesOf(week, '2026-12-07T15:00:00.000Z')).toBeNull();
  expect(arrangeMinutesOf(week, 'not-a-date')).toBeNull();
  expect(snapArrangeMinutes(23)).toBe(30);
  expect(snapArrangeMinutes(-10)).toBe(0);
  expect(formatArrangeSlot(enWeek, 9 * 60)).toBe('Tue 8 09:00');
});

test('arrangeAuto skips nights, avoids overlaps, and omits overflow tasks when week is full', () => {
  const placed = arrangeAuto(
    [
      { id: 'task:a', duration: 60 },
      { id: 'task:b', duration: 30 },
      { id: 'task:c', duration: 60 },
    ],
    [{ at: 7 * 60 + 30, duration: 60 }], // 07:30-08:30 booked
    6 * 60, // before 07:00
  );
  // a (60m) cannot start at 07:00 because it overlaps 07:30-08:30, so a goes to 08:30; b (30m) fits at 07:00; c goes to 09:30.
  expect(placed.get('task:b')).toBe(7 * 60);
  expect(placed.get('task:a')).toBe(8 * 60 + 30);
  expect(placed.get('task:c')).toBe(9 * 60 + 30);

  // Full week near end: a 120m task cannot cross midnight (23:30 + 120 > 1440).
  const late = arrangeAuto([{ id: 'task:late', duration: 120 }], [], ARRANGE_DAYS * DAY_MINUTES - 90);
  expect(late.size).toBe(0);
});

test('arrangeEntries separates waiting tasks, scheduled conversations, and pending legacy schedules', () => {
  const zone = { offsetMinutes: 0 };
  const tasks: KanbanTask[] = [
    makeTask({ id: 't-wait', title: 'Wait', sortOrder: 1 }),
    makeTask({ id: 't-other-ws', workspaceId: 'ws-other', title: 'Other backend' }),
    makeTask({ id: 't-none-ws', workspaceId: NONE_WORKSPACE_ID, title: 'None workspace' }),
    makeTask({ id: 't-linked', conversationIds: ['c-linked'], title: 'Task override title' }),
    makeTask({ id: 't-parent', title: 'Parent task' }),
    makeTask({ id: 't-sub', parentId: 't-parent', title: 'Subtask' }),
    makeTask({ id: 't-done', status: 'done', title: 'Done' }),
    makeTask({
      id: 't-legacy',
      title: 'Legacy pending',
      schedule: { id: 's1', at: '2026-12-08T10:00', action: 'start', text: 'go', provider: 'codex', status: 'pending' },
    }),
    makeTask({
      id: 't-legacy-done',
      title: 'Legacy cancelled',
      schedule: { id: 's2', at: '2026-12-08T10:00', action: 'start', text: 'go', status: 'cancelled' },
    }),
  ];
  const conversations: ConversationItem[] = [
    makeConversation('c-linked', { at: '2026-12-08T12:00:00.000Z' }),
    makeConversation('c-interrupted', { at: '2026-12-08T09:00:00.000Z', interrupted: true }),
    makeConversation('c-private', { at: '2026-12-08T11:00:00.000Z' }, { ephemeral: true }),
    makeConversation('c-archived', { at: '2026-12-08T11:30:00.000Z' }, { manifest: makeManifest('c-archived', { at: '2026-12-08T11:30:00.000Z' }, { archivedAt: '2026-12-08T01:00:00.000Z' }) }),
  ];

  const { waiting, scheduled } = arrangeEntries({
    tasks,
    conversations,
    workspaceIds: new Set(['ws-1']),
    zone,
    conversationTitle: (c) => c.title || 'Untitled',
  });

  // t-parent has child t-sub, so t-parent cannot start a conversation; t-wait (sortOrder 1) comes first, then equal-sortOrder items compare by id ('t-legacy-done' < 't-sub').
  expect(waiting.map((entry) => entry.id)).toEqual(['task:t-wait', 'task:t-legacy-done', 'task:t-sub']);
  expect(scheduled.map((entry) => ({ id: entry.id, kind: entry.kind, title: entry.title, interrupted: Boolean(entry.interrupted) }))).toEqual([
    { id: 'conv:c-interrupted', kind: 'conversation', title: 'Conv c-interrupted', interrupted: true },
    { id: 'legacy:t-legacy', kind: 'legacy', title: 'Legacy pending', interrupted: false },
    { id: 'conv:c-linked', kind: 'conversation', title: 'Task override title', interrupted: false },
  ]);
});

test('layoutArrangeDay limits visible lanes to 3 and emits overflow counts', () => {
  const { placed, overflow } = layoutArrangeDay([
    { id: 'a', at: 600, duration: 60 },
    { id: 'b', at: 600, duration: 30 },
    { id: 'c', at: 600, duration: 30 },
    { id: 'd', at: 600, duration: 30 },
    { id: 'e', at: 900, duration: 15 },
  ]);
  expect(placed.filter((entry) => entry.start === 600).map((entry) => [entry.item.id, entry.lane, entry.columns])).toEqual([
    ['a', 0, 3],
    ['b', 1, 3],
  ]);
  expect(overflow).toEqual([{ start: 600, count: 2 }]);
  expect(placed.find((entry) => entry.item.id === 'e')).toMatchObject({ start: 900, end: 930, lane: 0, columns: 1 });
});

test('ArrangeDurations hydrates, ignores junk, keeps early writes, and formats deterministically', async () => {
  const { kv, saved } = memoryKv({ 'arrange.durations.v1': { 'task:1': 60, 'task:bad': 45 } });
  const store = new ArrangeDurations(kv);
  store.set('task:early', 120);
  // Wait for initial kv write from early set only to inspect merge, actually kv had 'task:1': 60 originally.
  // Because memoryKv.setJson synchronously updated saved before hydrate ran: test with separate pre-seeded store!
  const seeded = memoryKv({ 'arrange.durations.v1': { 'task:1': 60, 'task:bad': 45 } });
  const store2 = new ArrangeDurations(seeded.kv);
  // Simulate pre-hydration in-memory early write without waiting on disk overwrite:
  const delayed = {
    getJson: async () => ({ 'task:1': 60, 'task:bad': 45 }),
    setJson: async () => undefined,
    remove: async () => undefined,
  };
  const store3 = new ArrangeDurations(delayed);
  store3.set('task:early', 120);
  await store3.hydrate();
  expect(store3.values.get()).toEqual({ 'task:1': 60, 'task:early': 120 });

  await store2.hydrate();
  expect(store2.values.get()).toEqual({ 'task:1': 60 });
  store2.set('task:1', 15); // default removes key
  expect(store2.values.get()).toEqual({});
  expect(seeded.saved.get('arrange.durations.v1')).toEqual({});
  void store;
  void saved;

  expect(arrangeDurationKey({ id: 'conv:1' })).toBe('conv:1');
  expect(arrangeDurationKey({ id: 'conv:1', task: makeTask({ id: 't9' }) })).toBe('task:t9');
  expect(formatArrangeDuration(15, 'en')).toBe('15 min');
  expect(formatArrangeDuration(120, 'zh-CN')).toBe('2 小时');
  expect(formatArrangeDuration(60, 'ja')).toBe('1 時間');
  expect(formatArrangeDuration(30, 'ko')).toBe('30분');
});

test('ArrangeScheduler creates, schedules, queues, rolls back on refusal, and syncs open sessions', async () => {
  const now = Date.parse('2026-12-08T10:00:00.000Z');
  const futureIso = '2026-12-08T12:00:00.000Z';
  const task = makeTask({ id: 'task-sched', title: 'Weekly audit', description: 'Run checks' });
  const tasks = [task];
  const attached: string[] = [];
  const detached: string[] = [];
  const upserted: ConversationManifest[] = [];
  const rememberedTitles: [string, string][] = [];
  const removed: string[] = [];
  const deletedRemote: string[] = [];
  let refreshed = 0;

  let requests: { type: string; payload: Record<string, unknown> }[] = [];
  let queueError: Error | null = null;
  let scheduleError: Error | null = null;

  const providers: ProviderDescriptor[] = [
    makeProvider('claude-code', false),
    makeProvider('codex', true),
  ];
  expect(pickSchedulableAgent(providers, [], 'ws-1')).toBe('codex');

  const syncedSchedules: (ConversationSchedule | null | undefined)[] = [];
  const openSessions = createStore<readonly ArrangeOpenSession[]>([
    {
      backendId: 'b1',
      state: createStore({ conversationId: 'conv-created' }),
      syncSchedule: (schedule) => syncedSchedules.push(schedule),
    },
  ]);

  const statusStore = createStore({ phase: 'open' as const, providers });
  const link = {
    status: statusStore,
    request: async (type: string, payload: Record<string, unknown>) => {
      requests.push({ type, payload });
      if (type === 'conversation.schedule' && scheduleError) throw scheduleError;
      if (type === 'conversation.queue.add' && queueError) throw queueError;
      if (type === 'conversation.schedule') {
        const at = typeof payload.at === 'string' ? payload.at : null;
        return { schedule: at ? { at } : null };
      }
      return {};
    },
    api: () => ({
      createConversation: async () => makeManifest('conv-created'),
      deleteConversation: async (id: string) => { deletedRemote.push(id); },
    }),
  };

  const scheduler = new ArrangeScheduler({
    links: { link: (id) => (id === 'b1' ? link : undefined) },
    conversations: {
      data: () => ({
        workspaces: [{ backendId: 'b1', id: 'ws-1', name: 'Repo', path: '/repo', sortOrder: 0, createdAt: 1, record: null }],
        conversations: [],
      }),
      upsert: (_backendId, manifest) => upserted.push(manifest),
      rememberTitle: (_backendId, id, title) => rememberedTitles.push([id, title]),
      remove: (_backendId, id) => removed.push(id),
      refresh: async () => { refreshed += 1; },
    },
    kanban: {
      tasks: () => tasks,
      attachConversation: (_b, _t, c) => attached.push(c),
      detachConversation: (_b, _t, c) => detached.push(c),
    },
    models: {
      models: () => [{ id: 'gpt-5', displayName: 'GPT-5', description: '', isDefault: true, supportedReasoningEfforts: ['medium'], defaultReasoningEffort: 'medium' }],
      remembered: () => ({ model: 'gpt-5', reasoningEffort: 'high' }),
      rememberedRunModes: () => ({ permissionMode: 'auto', workMode: 'implement' }),
    },
    openSessions,
    newItemId: () => 'item-1',
    now: () => now,
  });

  // 1. Happy path
  const ok = await scheduler.scheduleTaskAt('b1', task, futureIso);
  expect(ok).toEqual({ ok: true, conversationId: 'conv-created' });
  expect(attached).toEqual(['conv-created']);
  expect(rememberedTitles).toEqual([['conv-created', 'Weekly audit']]);
  expect(requests).toEqual([
    { type: 'conversation.schedule', payload: { conversationId: 'conv-created', at: futureIso } },
    {
      type: 'conversation.queue.add',
      payload: {
        conversationId: 'conv-created',
        itemId: 'item-1',
        text: expect.stringContaining('Weekly audit'),
        model: 'gpt-5',
        reasoningEffort: 'medium',
        permissionMode: 'auto',
        workMode: 'implement',
      },
    },
  ]);
  expect(refreshed).toBe(1);

  // 2. Reschedule & sendNow sync open ChatSession
  const newAt = new Date(now + 4 * 60 * 60_000);
  expect(await scheduler.scheduleConversation('b1', 'conv-created', newAt)).toEqual({ ok: true });
  expect(await scheduler.sendNow('b1', 'conv-created')).toEqual({ ok: true });
  expect(syncedSchedules).toEqual([{ at: newAt.toISOString() }, null]);

  // 3. Rollback on queue refusal (deletes newly created conversation & detaches task)
  requests = [];
  detached.length = 0;
  deletedRemote.length = 0;
  removed.length = 0;
  queueError = new Error('queue refused');
  const failed = await scheduler.scheduleTaskAt('b1', task, futureIso);
  expect(failed).toEqual({ ok: false, error: 'queue refused' });
  expect(detached).toEqual(['conv-created']);
  expect(deletedRemote).toEqual(['conv-created']);
  expect(removed).toEqual(['conv-created']);
  expect(requests.map((entry) => entry.type)).toEqual([
    'conversation.schedule',
    'conversation.queue.add',
    'conversation.schedule', // disarms schedule
  ]);
  expect(requests[2]?.payload).toEqual({ conversationId: 'conv-created', at: null });

  // 4. Queue timeout (`unknown` state) keeps conversation intact without rollback
  queueError = new ProtocolCommandError('lost ack', 'unknown', 'req-1');
  deletedRemote.length = 0;
  const unknown = await scheduler.scheduleTaskAt('b1', task, futureIso);
  expect(unknown.ok).toBe(false);
  expect(deletedRemote).toEqual([]);

  // 5. Schedule failure also rolls back created conversation
  queueError = null;
  scheduleError = new Error('too many scheduled');
  deletedRemote.length = 0;
  const failedSchedule = await scheduler.scheduleTaskAt('b1', task, futureIso);
  expect(failedSchedule).toEqual({ ok: false, error: 'too many scheduled' });
  expect(deletedRemote).toEqual(['conv-created']);
});
