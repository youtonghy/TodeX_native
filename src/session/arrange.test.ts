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
import { TaskScheduleDraftStore } from './scheduleConfig';
import { SmartWorkModeStore } from './smartWorkMode';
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

test('arrangeEntries marks saved local drafts and falls back to defaultProvider', () => {
  const { waiting } = arrangeEntries({
    tasks: [
      makeTask({ id: 't1', title: 'Drafted' }),
      makeTask({ id: 't2', title: 'Plain', createdAt: 2000 }),
    ],
    conversations: [],
    workspaceIds: new Set(['ws-1']),
    zone: { name: 'UTC', offsetMinutes: 0 },
    conversationTitle: (c) => c.title ?? '',
    defaultProvider: 'codex',
    drafts: {
      t1: {
        updatedAt: 123,
        prompt: 'Custom prompt',
        config: { provider: 'claude-code', mode: 'smart' },
      },
    },
  });
  expect(waiting).toHaveLength(2);
  expect(waiting[0]).toMatchObject({ id: 'task:t1', isDraft: true, provider: 'claude-code' });
  expect(waiting[1]).toMatchObject({ id: 'task:t2', provider: 'codex' });
  expect(waiting[1].isDraft).toBeUndefined();
});

test('scheduleTaskAt consumes saved draft and configures smart work mode', async () => {
  const now = Date.parse('2026-12-08T10:00:00.000Z');
  const futureIso = '2026-12-08T12:00:00.000Z';
  const task = makeTask({ id: 't-smart', title: 'Smart Task' });
  const drafts = new TaskScheduleDraftStore();
  drafts.set('b1', 't-smart', {
    prompt: 'Analyze and execute with care',
    config: { provider: 'claude-code', mode: 'smart' },
  });
  const smartKv = memoryKv();
  const smart = new SmartWorkModeStore(smartKv.kv);
  smart.setConfig({
    plan: { model: 'claude-opus', reasoningEffort: 'high', skill: 'plan-review' },
    execute: { model: 'claude-sonnet', reasoningEffort: 'medium' },
  });
  const requests: { type: string; payload: Record<string, unknown> }[] = [];

  const claudeProvider: ProviderDescriptor = {
    id: 'claude-code',
    displayName: 'Claude Code',
    available: true,
    profiles: [],
    models: [
      { id: 'claude-opus', displayName: 'Opus', description: '', isDefault: true, supportedReasoningEfforts: ['high'], defaultReasoningEffort: 'high' },
      { id: 'claude-sonnet', displayName: 'Sonnet', description: '', isDefault: false, supportedReasoningEfforts: ['medium'], defaultReasoningEffort: 'medium' },
    ],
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
      scheduledConversations: true,
      permissionConfig: { modes: ['ask', 'auto'], defaultMode: 'ask', supportsPlan: true },
    },
  };

  const scheduler = new ArrangeScheduler({
    links: {
      link: () => ({
        status: createStore({ phase: 'open' as const, providers: [claudeProvider] }),
        request: async (type, payload) => {
          requests.push({ type, payload });
          if (type === 'conversation.schedule') return { schedule: { at: futureIso } };
          return {};
        },
        api: () => ({
          createConversation: async () => makeManifest('conv-smart', undefined, { provider: 'claude-code', lastSequence: 0 }),
          deleteConversation: async () => undefined,
        }),
      }),
    },
    conversations: {
      data: () => ({
        workspaces: [{ backendId: 'b1', id: 'ws-1', name: 'Repo', path: '/repo', sortOrder: 0, createdAt: 1, record: null }],
        conversations: [],
      }),
      upsert: () => undefined,
      rememberTitle: () => undefined,
      remove: () => undefined,
      refresh: async () => undefined,
    },
    kanban: {
      tasks: () => [task],
      attachConversation: () => undefined,
      detachConversation: () => undefined,
    },
    models: {
      models: (_b, provider) => (provider === 'claude-code' ? claudeProvider.models : []),
      remembered: () => undefined,
      rememberedRunModes: () => undefined,
    },
    openSessions: createStore<readonly ArrangeOpenSession[]>([]),
    smartWorkMode: smart,
    drafts,
    skills: () => [{ resourceId: 'skill-plan-1', name: 'plan-review', description: 'Review plan', scope: 'user', source: 'user', active: true, valid: true }],
    newItemId: () => 'item-smart',
    now: () => now,
  });

  const result = await scheduler.scheduleTaskAt('b1', task, futureIso);
  expect(result).toEqual({ ok: true, conversationId: 'conv-smart' });
  expect(drafts.get('b1', 't-smart')).toBeUndefined();
  expect(smart.phase('b1', 'conv-smart')).toBe('plan');
  expect(requests[1]?.payload).toMatchObject({
    conversationId: 'conv-smart',
    text: 'Analyze and execute with care',
    model: 'claude-opus',
    permissionMode: 'ask',
    workMode: 'plan',
    afterPlan: { model: 'claude-sonnet', reasoningEffort: 'medium', permissionMode: 'auto' },
    skills: [{ resourceId: 'skill-plan-1', name: 'plan-review' }],
  });
});

test('loadScheduledQueue and updateScheduledConversation support editing, smart skills, rollback, and agent switch rules', async () => {
  const now = Date.parse('2026-12-08T10:00:00.000Z');
  const currentAt = '2026-12-08T11:00:00.000Z';
  const nextAt = '2026-12-08T15:00:00.000Z';
  const requests: { type: string; payload: Record<string, unknown> }[] = [];
  const replaced: [string, string][] = [];
  const removedLocal: string[] = [];
  const deletedRemote: string[] = [];
  let turnSequences: number[] = [];
  let addError: Error | null = null;

  const claudeProvider: ProviderDescriptor = {
    id: 'claude-code',
    displayName: 'Claude Code',
    available: true,
    profiles: [],
    models: [{ id: 'claude-opus', displayName: 'Opus', description: '', isDefault: true, supportedReasoningEfforts: ['high'], defaultReasoningEffort: 'high' }],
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
      scheduledConversations: true,
      permissionConfig: { modes: ['ask', 'auto'], defaultMode: 'ask', supportsPlan: true },
    },
  };
  const codexProvider: ProviderDescriptor = {
    id: 'codex',
    displayName: 'Codex',
    available: true,
    profiles: [],
    models: [{ id: 'gpt-5', displayName: 'GPT-5', description: '', isDefault: true, supportedReasoningEfforts: ['medium'], defaultReasoningEffort: 'medium' }],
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
      scheduledConversations: true,
      permissionConfig: { modes: ['ask', 'auto'], defaultMode: 'ask', supportsPlan: true },
    },
  };

  let conversations: ConversationItem[] = [{
    backendId: 'b1',
    id: 'conv-1',
    workspaceId: 'ws-1',
    title: 'Scheduled One',
    provider: 'claude-code',
    status: 'idle',
    lastSequence: 2,
    createdAt: 1000,
    updatedAt: 1000,
    legacyPlaintext: false,
    ephemeral: false,
    manifest: makeManifest('conv-1', { at: currentAt }, { provider: 'claude-code', lastSequence: 2 }),
  }];

  const smart = new SmartWorkModeStore(memoryKv().kv);
  smart.setConfig({
    plan: { model: 'claude-opus', reasoningEffort: 'high', skill: 'plan-skill' },
    execute: { model: 'claude-opus', reasoningEffort: 'high' },
  });

  const adopted: unknown[] = [];
  const openSessions = createStore<readonly ArrangeOpenSession[]>([{
    backendId: 'b1',
    state: createStore({ conversationId: 'conv-1', runtime: null }),
    syncSchedule: () => undefined,
    adoptFollowUps: (snap) => adopted.push(snap),
  }]);

  const scheduler = new ArrangeScheduler({
    links: {
      link: () => ({
        status: createStore({ phase: 'open' as const, providers: [claudeProvider, codexProvider] }),
        request: async (type, payload) => {
          requests.push({ type, payload });
          if (type === 'conversation.queue.list') {
            return {
              queue: {
                items: [
                  { id: 'q1', text: 'Old prompt', status: 'queued', queuedAt: '2026-12-08T09:00:00Z', contentCount: 1, skills: ['existing-skill'] },
                  { id: 'q2', text: 'Second item', status: 'queued', queuedAt: '2026-12-08T09:01:00Z', contentCount: 0, skills: [] },
                ],
                paused: false,
              },
            };
          }
          if (type === 'conversation.queue.take') {
            return {
              item: {
                id: 'q1',
                text: 'Old prompt',
                content: [{ type: 'file', uploadId: 'u1' }],
                skills: [{ resourceId: 's-existing', name: 'existing-skill' }],
              },
              queue: { items: [{ id: 'q2', text: 'Second item', status: 'queued', queuedAt: '2026-12-08T09:01:00Z', contentCount: 0, skills: [] }], paused: false },
            };
          }
          if (type === 'conversation.queue.add') {
            if (addError) throw addError;
            return { queue: { items: [{ id: 'q-new', text: payload.text }], paused: false } };
          }
          if (type === 'conversation.schedule') return { schedule: { at: payload.at } };
          return {};
        },
        api: () => ({
          createConversation: async ({ provider }) => makeManifest('conv-2', undefined, { provider, lastSequence: 0 }),
          deleteConversation: async (id) => { deletedRemote.push(id); },
          conversationTurns: async (conversationId) => ({ conversationId, events: [], sequences: turnSequences, hasMore: false, beforeSequence: 0 }),
        }),
      }),
    },
    conversations: {
      data: () => ({
        workspaces: [{ backendId: 'b1', id: 'ws-1', name: 'Repo', path: '/repo', sortOrder: 0, createdAt: 1, record: null }],
        conversations,
      }),
      upsert: (_b, manifest) => {
        conversations = [...conversations, {
          backendId: 'b1',
          id: manifest.id,
          workspaceId: 'ws-1',
          title: manifest.title ?? null,
          provider: manifest.provider,
          status: 'idle',
          lastSequence: manifest.lastSequence,
          createdAt: 2000,
          updatedAt: 2000,
          legacyPlaintext: false,
          ephemeral: false,
          manifest,
        }];
      },
      rememberTitle: () => undefined,
      remove: (_b, id) => { removedLocal.push(id); },
      refresh: async () => undefined,
    },
    kanban: {
      tasks: () => [makeTask({ id: 'task-1', conversationId: 'conv-1', conversationIds: ['conv-1'] })],
      attachConversation: () => undefined,
      detachConversation: () => undefined,
      replaceConversation: (_b, fromId, toId) => { replaced.push([fromId, toId]); },
    },
    models: {
      models: (_b, provider) => (provider === 'claude-code' ? claudeProvider.models : codexProvider.models),
      remembered: () => undefined,
      rememberedRunModes: () => undefined,
    },
    openSessions,
    smartWorkMode: smart,
    skills: () => [{ resourceId: 's-plan', name: 'plan-skill', description: '', scope: 'user', source: 'user', active: true, valid: true }],
    newItemId: () => 'q-new',
    now: () => now,
  });

  // 1. Load queue & check hasHistory
  const loaded = await scheduler.loadScheduledQueue('b1', 'conv-1');
  expect(loaded.ok).toBe(true);
  if (loaded.ok) {
    expect(loaded.hasHistory).toBe(false);
    expect(loaded.queue.items).toHaveLength(2);
  }
  expect(adopted.length).toBeGreaterThan(0);

  // 2. Same-agent update merges taken skills + smart plan skill and keeps front ordering
  const sameAgent = await scheduler.updateScheduledConversation('b1', 'conv-1', {
    provider: 'claude-code',
    mode: 'smart',
    prompt: 'Updated smart prompt',
    at: nextAt,
  });
  expect(sameAgent).toEqual({ ok: true, conversationId: 'conv-1' });
  const addCall = requests.find((entry) => entry.type === 'conversation.queue.add');
  expect(addCall?.payload).toMatchObject({
    text: 'Updated smart prompt',
    front: true,
    content: [{ type: 'file', uploadId: 'u1' }],
    skills: [
      { resourceId: 's-existing', name: 'existing-skill' },
      { resourceId: 's-plan', name: 'plan-skill' },
    ],
  });
  expect(smart.phase('b1', 'conv-1')).toBe('plan');

  // 3. Failed queue.add rolls back taken prompt
  requests.length = 0;
  addError = new Error('temporary failure');
  const failedAdd = await scheduler.updateScheduledConversation('b1', 'conv-1', {
    provider: 'claude-code',
    mode: 'implement',
    prompt: 'Will fail',
    at: nextAt,
  });
  expect(failedAdd).toEqual({ ok: false, error: 'temporary failure' });
  const rollbackAdd = requests.filter((entry) => entry.type === 'conversation.queue.add')[1];
  expect(rollbackAdd?.payload).toMatchObject({ itemId: 'q1', text: 'Old prompt', front: true });

  // 4. Switching agent succeeds when empty, replaces task link, deletes old conversation
  addError = null;
  requests.length = 0;
  const switched = await scheduler.updateScheduledConversation('b1', 'conv-1', {
    provider: 'codex',
    model: 'gpt-5',
    permissionMode: 'auto',
    mode: 'implement',
    prompt: 'Switched to codex',
    at: nextAt,
  });
  expect(switched).toEqual({ ok: true, conversationId: 'conv-2' });
  expect(replaced).toEqual([['conv-1', 'conv-2']]);
  expect(deletedRemote).toEqual(['conv-1']);
  expect(removedLocal).toEqual(['conv-1']);
  expect(smart.phase('b1', 'conv-1')).toBeNull();

  // 5. Switching agent refused once turns exist
  turnSequences = [1, 2];
  conversations = conversations.map((c) => (c.id === 'conv-2' ? { ...c, lastSequence: 2 } : c));
  const blocked = await scheduler.updateScheduledConversation('b1', 'conv-2', {
    provider: 'claude-code',
    mode: 'implement',
    prompt: 'Blocked switch',
    at: nextAt,
  });
  expect(blocked.ok).toBe(false);
});
