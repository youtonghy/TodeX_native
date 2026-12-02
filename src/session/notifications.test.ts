import { applyConversationRuntimeEvents, createConversationRuntime, type ConversationRuntime } from '@todex/protocol/conversationRuntime';
import type { ConversationEvent, ConversationManifest } from '@todex/protocol/v2';
import type { AppStateStatus } from 'react-native';
import type { BackendConversations, ConversationItem, ConversationStatus } from './conversations';
import type { AppStateSource } from './links';
import type { FeedEntry } from './notificationFeed';
import { NotificationService, type DeviceNotification, type NotificationPermission, type WatchedChat } from './notifications';
import type { PushChannel } from './pushChannel';
import { createStore } from './store';

const event = (sequence: number, type: string, payload: Record<string, unknown> = {}): ConversationEvent => ({
  schemaVersion: 2, eventId: `e${sequence}`, conversationId: 'c1', sequence, time: '2026-10-01T00:00:00Z', type, payload,
});

const apply = (runtime: ConversationRuntime, ...events: ConversationEvent[]) => applyConversationRuntimeEvents(runtime, events).state;

function item(id: string, status: ConversationStatus, extra: Partial<ConversationItem> = {}): ConversationItem {
  const manifest: ConversationManifest = { schemaVersion: 3, id, provider: 'codex', ownerId: 'o', workspace: '/w', status, lastSequence: 1, createdAt: '', updatedAt: '' };
  return { backendId: 'b1', id, workspaceId: 'w1', title: `Title ${id}`, provider: 'codex', status, lastSequence: 1, createdAt: 0, updatedAt: 0, legacyPlaintext: false, ephemeral: false, manifest, ...extra };
}

const list = (conversations: ConversationItem[], loadedAt = 1): BackendConversations => ({
  workspaces: [{ backendId: 'b1', id: 'w1', name: 'Workspace', path: '/w', sortOrder: 0, createdAt: 0, record: null }],
  conversations,
  loading: false,
  error: '',
  loadedAt,
});

function setup(options: { permission?: NotificationPermission | Error; enabled?: boolean } = {}) {
  const posted: DeviceNotification[] = [];
  const dismissed: string[] = [];
  const prefs = createStore({ notifications: options.enabled ?? true });
  const byBackend = createStore<Record<string, BackendConversations>>({});
  const chats = createStore<readonly WatchedChat[]>([]);
  const registered: string[] = [];
  const reported: unknown[] = [];
  const feed: FeedEntry[] = [];
  const pushChannel: PushChannel = {
    kind: 'remote',
    deviceToken: async () => ({ service: 'fcm', token: 'tok' }),
    register: async (backendId) => { registered.push(`+${backendId}`); },
    unregister: async (backendId) => { registered.push(`-${backendId}`); },
  };
  let onChange: (state: AppStateStatus) => void = () => undefined;
  const appState: AppStateSource = {
    currentState: 'active',
    addEventListener: (_type: 'change', listener: (state: AppStateStatus) => void) => { onChange = listener; return { remove: () => undefined }; },
  };
  const service = new NotificationService({
    presenter: {
      supported: () => options.permission !== 'unsupported',
      requestPermission: async () => {
        if (options.permission instanceof Error) throw options.permission;
        return options.permission ?? 'granted';
      },
      present: async (notification) => { posted.push(notification); },
      dismiss: async (id) => { dismissed.push(id); },
    },
    preferences: { state: prefs, setNotifications: (notifications) => prefs.set({ notifications }) },
    conversations: { byBackend },
    chats,
    backendIds: () => ['b1'],
    pushChannel,
    report: (error) => { reported.push(error); },
    feed: { add: (entry) => { feed.push(entry); } },
  });
  service.attach(appState);
  const chatState = createStore<{ conversationId: string; runtime: ConversationRuntime | null }>({ conversationId: 'c1', runtime: null });
  const chat: WatchedChat = { backendId: 'b1', state: chatState };
  const setRuntime = (runtime: ConversationRuntime) => chatState.set((state) => ({ ...state, runtime }));
  return { service, posted, feed, dismissed, prefs, byBackend, chats, chat, setRuntime, registered, reported, appState: (state: AppStateStatus) => onChange(state) };
}

const running = () => apply(createConversationRuntime('c1', 'w1'), event(1, 'turn.started', { turnId: 't1' }), event(2, 'message.delta', { text: 'Done  with\nthe work', turnId: 't1' }));

test('a live completion alerts once with the reply excerpt', () => {
  const { posted, chats, chat, setRuntime, byBackend } = setup();
  byBackend.set({ b1: list([item('c1', 'running')]) });
  chats.set([chat]);
  const live = running();
  setRuntime(live);
  const done = apply(live, event(3, 'turn.completed', { turnId: 't1' }));
  setRuntime(done);
  expect(posted).toEqual([expect.objectContaining({ title: 'Title c1', body: 'Done with the work', target: { backendId: 'b1', conversationId: 'c1' } })]);
  // The same turn settling again (a reprojection that ran it again) does not.
  setRuntime(live);
  setRuntime(done);
  expect(posted).toHaveLength(1);
});

test('a replayed completion never alerts', () => {
  const { posted, chats, chat, setRuntime } = setup();
  chats.set([chat]);
  // Opening projects a page into a fresh runtime: it was never seen running.
  setRuntime(createConversationRuntime('c1', 'w1'));
  setRuntime(apply(running(), event(3, 'turn.completed', { turnId: 't1' })));
  expect(posted).toHaveLength(0);
});

test('nothing alerts for the conversation on screen, or with alerts off', () => {
  const viewing = setup();
  viewing.service.viewed.set({ backendId: 'b1', conversationId: 'c1' });
  viewing.chats.set([viewing.chat]);
  viewing.setRuntime(running());
  viewing.setRuntime(apply(running(), event(3, 'turn.completed', { turnId: 't1' })));
  expect(viewing.posted).toHaveLength(0);

  // In the background the same screen is not being looked at.
  const away = setup();
  away.service.viewed.set({ backendId: 'b1', conversationId: 'c1' });
  away.appState('background');
  away.chats.set([away.chat]);
  away.setRuntime(running());
  away.setRuntime(apply(running(), event(3, 'turn.completed', { turnId: 't1' })));
  expect(away.posted).toHaveLength(1);

  const off = setup({ enabled: false });
  off.chats.set([off.chat]);
  off.setRuntime(running());
  off.setRuntime(apply(running(), event(3, 'turn.completed', { turnId: 't1' })));
  expect(off.posted).toHaveLength(0);
});

test('alerts raised out of sight go to the in-app history, also with device alerts off', () => {
  const off = setup({ enabled: false });
  off.byBackend.set({ b1: list([item('c1', 'running')]) });
  off.chats.set([off.chat]);
  off.setRuntime(running());
  off.setRuntime(apply(running(), event(3, 'turn.completed', { turnId: 't1' })));
  expect(off.posted).toHaveLength(0);
  expect(off.feed).toEqual([{
    kind: 'conversation', status: 'success', title: 'Title c1', description: 'Done with the work', backendId: 'b1', conversationId: 'c1',
  }]);

  // On screen: nothing is recorded either.
  const viewing = setup();
  viewing.service.viewed.set({ backendId: 'b1', conversationId: 'c1' });
  viewing.chats.set([viewing.chat]);
  viewing.setRuntime(running());
  viewing.setRuntime(apply(running(), event(3, 'turn.completed', { turnId: 't1' })));
  expect(viewing.feed).toHaveLength(0);

  // A private conversation's entry carries no content and is marked ephemeral; other conversations' manifest changes are recorded too.
  const others = setup();
  others.byBackend.set({ b1: list([item('c2', 'running', { ephemeral: true }), item('c3', 'running')]) });
  others.byBackend.set({ b1: list([item('c2', 'idle', { ephemeral: true }), item('c3', 'failed')]) });
  expect(others.feed).toEqual([
    expect.objectContaining({ conversationId: 'c2', status: 'success', description: '', ephemeral: true }),
    expect.objectContaining({ conversationId: 'c3', status: 'error', title: 'Title c3: the task failed' }),
  ]);
});

test('a side chat on screen beside the main one is quiet too, and showing it withdraws its alerts', () => {
  const beside = setup();
  beside.byBackend.set({ b1: list([item('c1', 'running')]) });
  beside.service.viewed.set({ backendId: 'b1', conversationId: 'main' });
  const stop = beside.service.view({ backendId: 'b1', conversationId: 'c1' });
  beside.chats.set([beside.chat]);
  beside.setRuntime(running());
  beside.setRuntime(apply(running(), event(3, 'turn.completed', { turnId: 't1' })));
  expect(beside.posted).toHaveLength(0);

  // Hidden again: its next request alerts, and showing it withdraws the alert.
  stop();
  expect(beside.service.alsoViewed.get()).toEqual([]);
  beside.setRuntime(apply(running(), event(3, 'permission.requested', { turnId: 't1', permissionId: 'p1', details: { command: 'ls' } })));
  expect(beside.posted).toHaveLength(1);
  beside.service.view({ backendId: 'b1', conversationId: 'c1' });
  expect(beside.dismissed).toEqual(['request:b1:p1']);
});

test('a failed turn alerts with the failure text', () => {
  const { posted, chats, chat, setRuntime, byBackend } = setup();
  byBackend.set({ b1: list([item('c1', 'running')]) });
  chats.set([chat]);
  setRuntime(running());
  setRuntime(apply(running(), event(3, 'turn.failed', { turnId: 't1', message: 'Rate   limited' })));
  expect(posted).toEqual([expect.objectContaining({ title: 'Title c1: the task failed', body: 'Rate limited' })]);
});

test('a request alerts once per id and is withdrawn once answered; opening the conversation withdraws the rest', () => {
  const { posted, dismissed, chats, chat, setRuntime, byBackend, service } = setup();
  byBackend.set({ b1: list([item('c1', 'running')]) });
  chats.set([chat]);
  const asked = apply(running(), event(3, 'permission.requested', { turnId: 't1', permissionId: 'p1', details: { command: 'rm -rf build' } }));
  setRuntime(asked);
  const question = apply(asked, event(4, 'permission.requested', { turnId: 't1', permissionId: 'p2', kind: 'user_input', details: { questions: [{ question: 'Which branch?' }] } }));
  setRuntime(question);
  expect(posted.map((entry) => [entry.id, entry.title, entry.body])).toEqual([
    ['request:b1:p1', 'Title c1 needs your approval', 'Wants to run a command: rm -rf build'],
    ['request:b1:p2', 'Title c1 has a question for you', 'Which branch?'],
  ]);
  setRuntime(apply(question, event(5, 'permission.resolved', { permissionId: 'p1' })));
  expect(dismissed).toEqual(['request:b1:p1']);
  // Still pending p2 is not posted again.
  expect(posted).toHaveLength(2);
  service.viewed.set({ backendId: 'b1', conversationId: 'c1' });
  expect(dismissed).toEqual(['request:b1:p1', 'request:b1:p2']);
});

test('a private conversation is announced without its title or content', () => {
  const { posted, chats, chat, setRuntime, byBackend } = setup();
  byBackend.set({ b1: list([item('c1', 'running', { ephemeral: true })]) });
  chats.set([chat]);
  setRuntime(running());
  const asked = apply(running(), event(3, 'permission.requested', { turnId: 't1', permissionId: 'p1', command: 'ls' }));
  setRuntime(asked);
  setRuntime(apply(asked, event(4, 'turn.completed', { turnId: 't1' })));
  expect(posted.map((entry) => [entry.title, entry.body])).toEqual([
    ['A private conversation is waiting for approval', ''],
    ['A private conversation has a new reply', ''],
  ]);
});

test('list status changes alert after the first load, without content, once', () => {
  const { posted, byBackend, dismissed } = setup();
  // The first load is the baseline, whatever it shows.
  byBackend.set({ b1: list([item('c1', 'running'), item('c2', 'running'), item('c3', 'idle'), item('c4', 'running')]) });
  expect(posted).toHaveLength(0);
  byBackend.set({ b1: list([item('c1', 'idle'), item('c2', 'waiting_permission'), item('c3', 'idle'), item('c4', 'failed')]) });
  expect(posted.map((entry) => [entry.target.conversationId, entry.title, entry.body])).toEqual([
    ['c1', 'Title c1', 'Task finished. Tap to view the reply.'],
    ['c2', 'Title c2 needs your approval', ''],
    ['c4', 'Title c4: the task failed', 'The task failed. Tap to see why.'],
  ]);
  // An unchanged refresh alerts nothing; leaving the wait withdraws its alert.
  byBackend.set({ b1: list([item('c1', 'idle'), item('c2', 'waiting_permission'), item('c3', 'idle'), item('c4', 'failed')]) });
  expect(posted).toHaveLength(3);
  byBackend.set({ b1: list([item('c1', 'idle'), item('c2', 'running'), item('c3', 'idle'), item('c4', 'failed')]) });
  expect(dismissed).toEqual([posted[1]?.id]);
  expect(posted).toHaveLength(3);
});

test('the list leaves out child conversations, untitled ones fall back to the workspace, and a not-loaded backend is no baseline', () => {
  const { posted, byBackend } = setup();
  byBackend.set({ b1: list([item('c1', 'running')], 0) });
  byBackend.set({ b1: list([item('c1', 'idle')]) });
  expect(posted).toHaveLength(0);
  const child = item('c2', 'running', { manifest: { ...item('c2', 'running').manifest, parentConversationId: 'c1' } });
  byBackend.set({ b1: list([item('c1', 'running', { title: null }), child]) });
  byBackend.set({ b1: list([item('c1', 'idle', { title: null }), { ...child, status: 'idle' }]) });
  expect(posted.map((entry) => entry.title)).toEqual(['Workspace']);
});

test('a change an open chat announced is not announced again by the list', () => {
  const { posted, chats, chat, setRuntime, byBackend } = setup();
  byBackend.set({ b1: list([item('c1', 'running')]) });
  chats.set([chat]);
  setRuntime(running());
  setRuntime(apply(running(), event(3, 'turn.completed', { turnId: 't1' })));
  // The chat closes before the list learns the turn ended.
  chats.set([]);
  byBackend.set({ b1: list([item('c1', 'idle')]) });
  expect(posted).toHaveLength(1);
  // While a chat is open the list stays quiet about it.
  chats.set([chat]);
  byBackend.set({ b1: list([item('c1', 'failed')]) });
  expect(posted).toHaveLength(1);
});

test('turning alerts on asks the system first and registers a push token; off withdraws it', async () => {
  const denied = setup({ enabled: false, permission: 'denied' });
  await expect(denied.service.setEnabled(true)).resolves.toBe('denied');
  expect(denied.prefs.get().notifications).toBe(false);
  const unsupported = setup({ enabled: false, permission: 'unsupported' });
  await expect(unsupported.service.setEnabled(true)).resolves.toBe('unsupported');

  const granted = setup({ enabled: false });
  await expect(granted.service.setEnabled(true)).resolves.toBe('granted');
  expect(granted.prefs.get().notifications).toBe(true);
  await granted.service.setEnabled(false);
  expect(granted.prefs.get().notifications).toBe(false);
  expect(granted.registered).toEqual(['+b1', '-b1']);
});

test('a system call that throws while turning alerts on is reported and leaves them off', async () => {
  const failure = new Error('setNotificationChannelAsync has been rejected');
  const failing = setup({ enabled: false, permission: failure });
  await expect(failing.service.setEnabled(true)).resolves.toBe('failed');
  expect(failing.prefs.get().notifications).toBe(false);
  expect(failing.reported).toEqual([failure]);
  expect(failing.registered).toEqual([]);
});
