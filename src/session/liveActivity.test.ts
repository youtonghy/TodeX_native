import type { ConversationManifest } from '@todex/protocol/v2';
import type { AppStateStatus } from 'react-native';
import type { BackendConversations, ConversationItem, ConversationStatus } from './conversations';
import type { AppStateSource } from './links';
import { LIVE_ACTIVITY_LINGER_MS, LIVE_ACTIVITY_STALE_MS, LiveActivityService, liveActivityUrl, type LiveActivityContent } from './liveActivity';
import { createStore } from './store';

function item(id: string, status: ConversationStatus, extra: Partial<ConversationItem> = {}): ConversationItem {
  const manifest: ConversationManifest = { schemaVersion: 3, id, provider: 'codex', ownerId: 'o', workspace: '/w', status, lastSequence: 1, createdAt: '', updatedAt: '' };
  return { backendId: 'b1', id, workspaceId: 'w1', title: `Title ${id}`, provider: 'codex', status, lastSequence: 1, createdAt: 0, updatedAt: 0, legacyPlaintext: false, ephemeral: false, manifest, ...extra };
}

const list = (conversations: ConversationItem[], extra: Partial<BackendConversations> = {}): BackendConversations => ({
  workspaces: [{ backendId: 'b1', id: 'w1', name: 'Workspace', path: '/w', sortOrder: 0, createdAt: 0, record: null }],
  conversations,
  loading: false,
  error: '',
  loadedAt: 1,
  ...extra,
});

type Call = { kind: 'show'; content: LiveActivityContent; staleAt?: number } | { kind: 'end'; content: LiveActivityContent | null; dismissAt?: number };

function setup(options: { supported?: boolean; enabled?: boolean; listed?: (backendId: string) => boolean } = {}) {
  const calls: Call[] = [];
  const titles: string[] = [];
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  const now = 1_000_000;
  const prefs = createStore({ liveActivity: options.enabled ?? true });
  const byBackend = createStore<Record<string, BackendConversations>>({});
  let onChange: (state: AppStateStatus) => void = () => undefined;
  const appState: AppStateSource = {
    currentState: 'active',
    addEventListener: (_type: 'change', listener: (state: AppStateStatus) => void) => { onChange = listener; return { remove: () => undefined }; },
  };
  const service = new LiveActivityService({
    presenter: {
      supported: () => options.supported ?? true,
      show: async (content, staleAt) => { calls.push({ kind: 'show', content, staleAt }); },
      end: async (content, dismissAt) => { calls.push({ kind: 'end', content, dismissAt }); },
    },
    preferences: prefs,
    conversations: { byBackend },
    wantTitle: (backendId, conversationId) => { titles.push(`${backendId}/${conversationId}`); },
    backendName: () => 'Studio',
    ...(options.listed ? { listed: options.listed } : {}),
    now: () => now,
    setTimeout: (callback) => { const id = nextTimer++; timers.set(id, callback); return id; },
    clearTimeout: (handle) => { if (typeof handle === 'number') timers.delete(handle); },
  });
  service.attach(appState);
  /** Runs the pending apply and lets the presenter's queue settle. */
  const flush = async () => {
    for (const [id, callback] of [...timers]) { timers.delete(id); callback(); }
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  };
  return { calls, titles, prefs, byBackend, flush, now, appState: (state: AppStateStatus) => onChange(state) };
}

test('it clears a previous run\'s activity and shows the newest waiting task before running ones', async () => {
  const { calls, titles, byBackend, flush } = setup();
  byBackend.set({ b1: list([item('c1', 'running', { updatedAt: 3 }), item('c2', 'waiting_permission', { updatedAt: 1 }), item('c3', 'idle')]) });
  await flush();
  expect(calls[0]).toEqual({ kind: 'end', content: null, dismissAt: undefined });
  expect(calls[1]).toEqual({
    kind: 'show',
    staleAt: undefined,
    content: expect.objectContaining({ phase: 'waiting', title: 'Title c2', detail: 'Workspace · Studio', running: 1, waiting: 1, url: 'todex://home' }),
  });
  expect(titles).toEqual(['b1/c2']);
});

test('one active task links to its conversation; an unchanged list shows nothing new', async () => {
  const { calls, byBackend, flush } = setup();
  byBackend.set({ b1: list([item('c1', 'running')]) });
  await flush();
  expect(calls.at(-1)).toMatchObject({ kind: 'show', content: { phase: 'running', url: liveActivityUrl({ backendId: 'b1', conversationId: 'c1' }) } });
  byBackend.set({ b1: list([item('c1', 'running', { lastSequence: 5 })]) });
  await flush();
  expect(calls.filter((call) => call.kind === 'show')).toHaveLength(1);
});

test('the last task ending ends the activity with how it ended, after a while', async () => {
  const { calls, byBackend, flush, now } = setup();
  byBackend.set({ b1: list([item('c1', 'running')]) });
  await flush();
  byBackend.set({ b1: list([item('c1', 'failed')]) });
  await flush();
  expect(calls.at(-1)).toEqual({ kind: 'end', dismissAt: now + LIVE_ACTIVITY_LINGER_MS, content: expect.objectContaining({ phase: 'failed', title: 'Title c1', running: 0, waiting: 0 }) });
  // Nothing left to end.
  byBackend.set({ b1: list([item('c1', 'idle')]) });
  await flush();
  expect(calls.filter((call) => call.kind === 'end')).toHaveLength(2);
});

test('a private conversation shows nothing of itself', async () => {
  const { calls, byBackend, flush } = setup();
  byBackend.set({ b1: list([item('c1', 'running', { ephemeral: true, title: 'Secret plan' })]) });
  await flush();
  expect(calls.at(-1)).toMatchObject({ kind: 'show', content: { title: 'Private conversation', detail: 'Studio' } });
});

test('cached lists, archived and child conversations do not start it', async () => {
  const { calls, byBackend, flush } = setup();
  const archived = item('c2', 'running');
  archived.manifest = { ...archived.manifest, archivedAt: '2026-10-01T00:00:00Z' };
  byBackend.set({
    b1: list([item('c1', 'running')], { loadedAt: 0, fromCache: true }),
    b2: list([archived, item('c3', 'running', { manifest: { ...item('c3', 'running').manifest, parentConversationId: 'c0' } })]),
  });
  await flush();
  expect(calls.filter((call) => call.kind === 'show')).toHaveLength(0);
});

test('the background marks it stale when the links close; coming back refreshes it', async () => {
  const { calls, byBackend, flush, now, appState } = setup();
  byBackend.set({ b1: list([item('c1', 'running')]) });
  await flush();
  appState('background');
  await flush();
  expect(calls.at(-1)).toMatchObject({ kind: 'show', staleAt: now + LIVE_ACTIVITY_STALE_MS });
  appState('active');
  await flush();
  expect(calls.at(-1)).toMatchObject({ kind: 'show', staleAt: undefined });
});

test('nothing new starts from the background', async () => {
  const { calls, byBackend, flush, appState } = setup();
  appState('background');
  byBackend.set({ b1: list([item('c1', 'running')]) });
  await flush();
  expect(calls.filter((call) => call.kind === 'show')).toHaveLength(0);
});

test('turning it off ends it at once; turning it on shows it again', async () => {
  const { calls, prefs, byBackend, flush } = setup();
  byBackend.set({ b1: list([item('c1', 'running')]) });
  await flush();
  prefs.set({ liveActivity: false });
  await flush();
  expect(calls.at(-1)).toEqual({ kind: 'end', content: null, dismissAt: undefined });
  prefs.set({ liveActivity: true });
  await flush();
  expect(calls.at(-1)).toMatchObject({ kind: 'show', content: { phase: 'running' } });
});

test('an unsupported device does nothing', async () => {
  const { calls, byBackend, flush } = setup({ supported: false });
  byBackend.set({ b1: list([item('c1', 'running')]) });
  await flush();
  expect(calls).toEqual([]);
});

test('a backend hidden while its group is left does not start it', async () => {
  const { calls, byBackend, flush } = setup({ listed: (backendId) => backendId !== 'b2' });
  byBackend.set({ b2: list([item('c9', 'running', { backendId: 'b2' })]) });
  await flush();
  expect(calls.filter((call) => call.kind === 'show')).toEqual([]);
});
