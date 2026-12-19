import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import type { KeyValueStore } from '../platform/storage';
import { KANBAN_IDLE_POLL_INTERVAL_MS, KANBAN_POLL_INTERVAL_MS, KANBAN_PUSH_DEBOUNCE_MS, KanbanTasks, conversationTaskMeta, kanbanSubtasks, kanbanTasksForWorkspace, type KanbanTask } from './kanbanTasks';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import type { AppStateSource } from './links';
import { createStore } from './store';

type Handler = (request: SecureRequest) => SecureResponse;

const json = (value: unknown, status = 200): SecureResponse => ({
  status, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(value)),
});

const remoteTask = (id: string, extra: Partial<KanbanTask> = {}): KanbanTask => ({
  id, workspaceId: 'ws', title: id, status: 'planned', createdAt: 1, updatedAt: 1, ...extra,
});

/** Manual timers: `advance` runs what is due. */
function manualTimers() {
  let clock = 0;
  let next = 1;
  const pending = new Map<number, { at: number; run: () => void; every?: number }>();
  return {
    timers: {
      setTimeout: (run: () => void, ms: number) => { const id = next++; pending.set(id, { at: clock + ms, run }); return id; },
      clearTimeout: (id: unknown) => { if (typeof id === 'number') pending.delete(id); },
      setInterval: (run: () => void, ms: number) => { const id = next++; pending.set(id, { at: clock + ms, run, every: ms }); return id; },
      clearInterval: (id: unknown) => { if (typeof id === 'number') pending.delete(id); },
    },
    advance(ms: number) {
      clock += ms;
      for (const [id, timer] of [...pending]) {
        if (timer.at > clock) continue;
        if (timer.every) timer.at += timer.every;
        else pending.delete(id);
        timer.run();
      }
    },
    count: () => pending.size,
  };
}

function setup(handler: Handler, options: { cached?: unknown } = {}) {
  const requests: SecureRequest[] = [];
  const status = createStore<LinkStatus>({ ...INITIAL_LINK_STATUS, phase: 'open' });
  const link: LinkHandle = {
    id: 'b1', status, request: async () => ({}), api: () => null,
    fetch: async (request) => { requests.push(request); return handler(request); },
  };
  let events: LinkEvents = {};
  const saved: unknown[] = [];
  const kv: KeyValueStore = {
    getJson: async () => options.cached ?? null,
    setJson: async (_key, value) => { saved.push(value); },
    remove: async () => undefined,
  };
  const clock = manualTimers();
  let now = 1000;
  const appState: AppStateSource = { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) };
  const store = new KanbanTasks(
    { link: () => link, listen: (listener) => { events = listener; return () => undefined; } },
    { kv, timers: clock.timers, now: () => now, random: () => 0.5 },
  );
  const stop = store.attach(appState);
  return {
    store, requests, saved, clock, appState, stop,
    open: () => events.onOpen?.(link),
    close: () => events.onClose?.(link),
    tick: (ms = 1) => { now += ms; },
    settle: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
    puts: () => requests.filter((request) => request.method === 'PUT').map((request) => JSON.parse(String(request.body)) as { tasks: Record<string, unknown>[] }),
  };
}

test('merges the backend copy last-writer-wins and keeps tombstones', async () => {
  const remote = [
    remoteTask('kept', { updatedAt: 5, title: 'remote newer' }),
    remoteTask('gone', { updatedAt: 9, deletedAt: 9 }),
  ];
  const { store, open, settle } = setup(() => json({ tasks: remote, timeZone: { name: 'Asia/Shanghai', offsetMinutes: 480 } }), {
    cached: { b1: [remoteTask('kept', { updatedAt: 2, title: 'local older' }), remoteTask('gone', { updatedAt: 3 }), remoteTask('local', { updatedAt: 4 })] },
  });
  open();
  await settle();
  await settle();
  const tasks = store.tasks('b1');
  expect(tasks.find((task) => task.id === 'kept')?.title).toBe('remote newer');
  expect(tasks.find((task) => task.id === 'gone')?.deletedAt).toBe(9);
  expect(tasks.some((task) => task.id === 'local')).toBe(true);
  // The tombstone is kept for sync but not shown.
  expect(kanbanTasksForWorkspace(tasks, 'ws').map((task) => task.id)).toEqual(['kept', 'local']);
  expect(store.syncState('b1').timeZone).toEqual({ name: 'Asia/Shanghai', offsetMinutes: 480 });
});

test('pushes local edits after the debounce, with tombstones and an explicit priority', async () => {
  const { store, open, settle, clock, puts, tick } = setup((request) => (request.method === 'GET' ? json({ tasks: [] }) : json({ tasks: [] })));
  open();
  await settle();
  const task = store.add('b1', 'ws', '  Ship it  ', { priority: 'high', dueDate: '2026-12-01' });
  expect(task).toMatchObject({ title: 'Ship it', priority: 'high', dueDate: '2026-12-01', status: 'planned' });
  tick();
  store.setPriority('b1', task?.id ?? '', null);
  expect(puts()).toHaveLength(0);
  clock.advance(KANBAN_PUSH_DEBOUNCE_MS);
  await settle();
  expect(puts()).toHaveLength(1);
  expect(puts()[0].tasks[0]).toMatchObject({ title: 'Ship it', priority: 'none', conversationIds: [] });
  tick();
  store.remove('b1', task?.id ?? '');
  clock.advance(KANBAN_PUSH_DEBOUNCE_MS);
  await settle();
  expect(puts()[1].tasks[0].deletedAt).toBeGreaterThan(0);
});

test('a 404 keeps the board on this device until the link opens again', async () => {
  let supported = false;
  const { store, open, close, settle, clock, requests } = setup((request) => (supported ? json({ tasks: [] }) : json({}, request.method === 'GET' ? 404 : 404)));
  open();
  await settle();
  expect(store.syncState('b1').supported).toBe(false);
  store.add('b1', 'ws', 'Local only');
  clock.advance(KANBAN_PUSH_DEBOUNCE_MS);
  clock.advance(KANBAN_POLL_INTERVAL_MS);
  await settle();
  // Only the first GET: no push, no further polls.
  expect(requests).toHaveLength(1);
  expect(store.tasks('b1')).toHaveLength(1);
  close();
  supported = true;
  open();
  await settle();
  await settle();
  expect(store.syncState('b1').supported).toBe(true);
  clock.advance(KANBAN_PUSH_DEBOUNCE_MS);
  await settle();
  expect(requests.filter((request) => request.method === 'PUT')).toHaveLength(1);
});

test('a refused push shows its message until one is accepted', async () => {
  let refuse = true;
  const { store, open, settle, clock } = setup((request) => {
    if (request.method === 'GET') return json({ tasks: [] });
    return refuse ? json({ error: { code: 'INVALID_REQUEST', message: 'too many tasks' } }, 400) : json({ tasks: [] });
  });
  open();
  await settle();
  store.add('b1', 'ws', 'One');
  clock.advance(KANBAN_PUSH_DEBOUNCE_MS);
  await settle();
  expect(store.syncState('b1').error).toBe('Plan sync failed: too many tasks');
  refuse = false;
  store.add('b1', 'ws', 'Two');
  clock.advance(KANBAN_PUSH_DEBOUNCE_MS);
  await settle();
  expect(store.syncState('b1').error).toBe('');
});

test('polls every 15 s while a plan screen is open and the app in the foreground', async () => {
  const { store, open, close, settle, clock, requests, appState } = setup(() => json({ tasks: [] }));
  open();
  await settle();
  const unwatch = store.watch();
  await settle();
  requests.splice(0);
  clock.advance(KANBAN_POLL_INTERVAL_MS);
  await settle();
  expect(requests.filter((request) => request.method === 'GET')).toHaveLength(1);
  Object.assign(appState, { currentState: 'background' });
  clock.advance(KANBAN_POLL_INTERVAL_MS);
  await settle();
  expect(requests.filter((request) => request.method === 'GET')).toHaveLength(1);
  unwatch();
  close();
  expect(clock.count()).toBe(0);
});

test('without a plan screen it pulls once a minute', async () => {
  const { open, close, settle, clock, tick, requests } = setup(() => json({ tasks: [] }));
  const advance = (ms: number) => { tick(ms); clock.advance(ms); };
  open();
  await settle();
  requests.splice(0);
  for (let elapsed = 0; elapsed < KANBAN_IDLE_POLL_INTERVAL_MS - KANBAN_POLL_INTERVAL_MS; elapsed += KANBAN_POLL_INTERVAL_MS) {
    advance(KANBAN_POLL_INTERVAL_MS);
    await settle();
  }
  expect(requests).toHaveLength(0);
  advance(KANBAN_POLL_INTERVAL_MS);
  await settle();
  expect(requests.filter((request) => request.method === 'GET')).toHaveLength(1);
  close();
});

test('subtasks roll their status up to the parent', () => {
  const { store, tick } = setup(() => json({ tasks: [] }));
  const parent = store.add('b1', 'ws', 'Parent');
  const pid = parent?.id ?? '';
  tick();
  const a = store.add('b1', 'other-ws-ignored', 'A', { parentId: pid });
  tick();
  const b = store.add('b1', 'ws', 'B', { parentId: pid });
  expect(a?.workspaceId).toBe('ws');
  // One level only.
  expect(store.add('b1', 'ws', 'nested', { parentId: a?.id })).toBeNull();
  const status = () => store.tasks('b1').find((task) => task.id === pid)?.status;
  tick();
  store.setStatus('b1', a?.id ?? '', 'in-progress');
  expect(status()).toBe('in-progress');
  tick();
  store.setStatus('b1', a?.id ?? '', 'done');
  store.setStatus('b1', b?.id ?? '', 'done');
  expect(status()).toBe('done');
  tick();
  store.setStatus('b1', b?.id ?? '', 'planned');
  expect(status()).toBe('in-progress');
  // Deleting the parent removes its subtasks too.
  store.remove('b1', pid);
  expect(store.tasks('b1').every((task) => task.deletedAt)).toBe(true);
  expect(kanbanSubtasks(store.tasks('b1'), pid)).toEqual([]);
});

test('moving rewrites the sort order of every touched group', () => {
  const { store, tick } = setup(() => json({ tasks: [] }));
  const ids = ['A', 'B', 'C'].map((title) => { tick(); return store.add('b1', 'ws', title)?.id ?? ''; });
  const order = (status: string) => kanbanTasksForWorkspace(store.tasks('b1'), 'ws').filter((task) => task.status === status).map((task) => [task.title, task.sortOrder]);
  store.shift('b1', ids[2], -1);
  expect(order('planned')).toEqual([['A', 0], ['C', 1], ['B', 2]]);
  store.setStatus('b1', ids[0], 'done');
  expect(order('planned')).toEqual([['C', 0], ['B', 1]]);
  expect(order('done')).toEqual([['A', 0]]);
  // Out of range: nothing moves.
  store.shift('b1', ids[2], -1);
  expect(order('planned')).toEqual([['C', 0], ['B', 1]]);
  // A new planned task goes after the ordered ones.
  tick();
  store.add('b1', 'ws', 'D');
  expect(order('planned')).toEqual([['C', 0], ['B', 1], ['D', 2]]);
});

test('links conversations and counts them for the conversation list chip', () => {
  const { store, tick } = setup(() => json({ tasks: [] }));
  const one = store.add('b1', 'ws', 'One')?.id ?? '';
  tick();
  const two = store.add('b1', 'ws', 'Two')?.id ?? '';
  store.attachConversation('b1', one, 'c1');
  store.attachConversation('b1', one, 'c2');
  store.attachConversation('b1', two, 'c1');
  store.setStatus('b1', two, 'done');
  expect(store.tasks('b1').find((task) => task.id === one)).toMatchObject({ conversationId: 'c1', conversationIds: ['c1', 'c2'] });
  const meta = store.conversationMeta('b1');
  expect(meta).toEqual({ c1: { count: 2, pending: 1 } });
  // The same object while nothing changed.
  expect(store.conversationMeta('b1')).toBe(meta);
  store.detachConversation('b1', one, 'c1');
  expect(store.tasks('b1').find((task) => task.id === one)).toMatchObject({ conversationId: 'c2', conversationIds: ['c2'] });
  expect(conversationTaskMeta(store.tasks('b1'))).toEqual({ c1: { count: 1, pending: 0 }, c2: { count: 1, pending: 1 } });
});

test('cancelling a schedule keeps it as cancelled', () => {
  const schedule = { id: 's1', at: '2026-12-01T09:00', action: 'start' as const, text: 'go', status: 'pending' as const };
  const { store } = setup(() => json({ tasks: [] }));
  store.byBackend.set({ b1: [remoteTask('t', { schedule })] });
  store.cancelSchedule('b1', 't');
  expect(store.tasks('b1')[0].schedule).toEqual({ ...schedule, status: 'cancelled' });
});

test('date ranges: a start is kept only before the due date, and pushes carry it', async () => {
  const { store, open, settle, clock, puts, tick } = setup(() => json({ tasks: [] }));
  open();
  await settle();
  const task = store.add('b1', 'ws', 'Range', { startDate: '2026-12-01', dueDate: '2026-12-05' });
  expect(task).toMatchObject({ startDate: '2026-12-01', dueDate: '2026-12-05' });
  // A start without a due date, or not before it, is dropped.
  expect(store.add('b1', 'ws', 'No due', { startDate: '2026-12-01' })).not.toHaveProperty('startDate');
  expect(store.add('b1', 'ws', 'One day', { startDate: '2026-12-05', dueDate: '2026-12-05' })).not.toHaveProperty('startDate');
  clock.advance(KANBAN_PUSH_DEBOUNCE_MS);
  await settle();
  expect(puts()[0].tasks.find((item) => item.title === 'Range')).toMatchObject({ startDate: '2026-12-01', dueDate: '2026-12-05' });
  const id = task?.id ?? '';
  tick();
  // A due date alone makes a one-day task; clearing both clears the range.
  store.updateDetails('b1', id, { dueDate: '2026-12-09' });
  expect(store.tasks('b1').find((item) => item.id === id)).toMatchObject({ dueDate: '2026-12-09' });
  expect(store.tasks('b1').find((item) => item.id === id)).not.toHaveProperty('startDate');
  store.updateDetails('b1', id, { startDate: '2026-12-02', dueDate: '2026-12-09' });
  expect(store.tasks('b1').find((item) => item.id === id)).toMatchObject({ startDate: '2026-12-02', dueDate: '2026-12-09' });
  store.updateDetails('b1', id, { startDate: '', dueDate: '' });
  expect(store.tasks('b1').find((item) => item.id === id)).not.toHaveProperty('dueDate');
  expect(store.tasks('b1').find((item) => item.id === id)).not.toHaveProperty('startDate');
});

test('replaceConversation swaps a linked conversation id in place without duplicates', () => {
  const { store } = setup(() => json({ tasks: [] }));
  const task = store.add('b1', 'ws', 'Replace link');
  const taskId = task?.id ?? '';
  store.attachConversation('b1', taskId, 'c-old');
  store.attachConversation('b1', taskId, 'c-keep');
  store.replaceConversation('b1', 'c-old', 'c-new');
  expect(store.tasks('b1').find((item) => item.id === taskId)).toMatchObject({
    conversationId: 'c-new',
    conversationIds: ['c-new', 'c-keep'],
  });
  store.replaceConversation('b1', 'c-new', 'c-keep');
  expect(store.tasks('b1').find((item) => item.id === taskId)).toMatchObject({
    conversationId: 'c-keep',
    conversationIds: ['c-keep'],
  });
});
