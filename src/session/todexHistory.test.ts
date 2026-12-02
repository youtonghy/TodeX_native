import { ConnectionError, ConnectionErrorType } from '@todex/protocol/connectionError';
import type { ConversationStorageEntry, HistoryCleanupPolicyResponse } from '@todex/protocol/v2';
import type { CleanupNotice } from './nativeHistory';
import { CLEANUP_BATCH, TodexHistory, chosenEntries, cleanupBatches, visibleEntries, type TodexHistoryApi } from './todexHistory';

const entry = (id: string, patch: Partial<ConversationStorageEntry> = {}): ConversationStorageEntry => ({
  schemaVersion: 3, id, provider: 'codex', ownerId: 'o', workspace: '/w/app', status: 'idle', lastSequence: 1,
  createdAt: '', updatedAt: '2026-01-01T00:00:00Z', bytes: 100, ...patch,
});

const policy: HistoryCleanupPolicyResponse = { policy: { enabled: false, maxAgeDays: 30, maxTotalBytes: null }, lastRun: null, nextRunAt: null };

function notFound(): ConnectionError {
  const error = new ConnectionError(ConnectionErrorType.SERVER_ERROR, 'not found', 'HTTP 404');
  error.httpStatus = 404;
  return error;
}

function setup(conversations: ConversationStorageEntry[], overrides: Partial<TodexHistoryApi> = {}, isPrivate?: (id: string) => boolean) {
  const api: TodexHistoryApi = {
    getHistoryStorage: jest.fn(async () => ({ totalBytes: 1234, count: conversations.length, measuredAt: '2026-01-01T00:00:00Z', conversations })),
    cleanupConversations: jest.fn(async (ids: string[]) => ({ deleted: ids, skipped: [], freedBytes: ids.length * 100 })),
    getHistoryCleanupPolicy: jest.fn(async () => policy),
    updateHistoryCleanupPolicy: jest.fn(async (next) => ({ ...policy, policy: next })),
    runHistoryCleanupPolicy: jest.fn(async () => ({ deleted: ['old'], skipped: [], freedBytes: 10, lastRun: { at: '', trigger: 'manual' as const, deleted: 1, freedBytes: 10, error: null } })),
    ...overrides,
  };
  const notices: CleanupNotice[] = [];
  const forgotten: string[][] = [];
  const model = new TodexHistory({ api: () => api, forget: (ids) => { forgotten.push([...ids]); }, notify: (notice) => notices.push(notice), ...(isPrivate ? { isPrivate } : {}) });
  return { model, api, notices, forgotten };
}

test('ids go in batches of at most 500, without repeats', () => {
  const ids = Array.from({ length: 1201 }, (_, index) => `c${index}`);
  const batches = cleanupBatches([...ids, 'c0']);
  expect(batches.map((batch) => batch.length)).toEqual([CLEANUP_BATCH, CLEANUP_BATCH, 201]);
  expect(batches.flat()).toEqual(ids);
});

test('running conversations cannot be chosen; search matches titles and workspaces; sorts', () => {
  const entries = [
    entry('old', { updatedAt: '2025-01-01T00:00:00Z' }),
    entry('big', { bytes: 9000, workspace: '/w/site' }),
    entry('live', { status: 'running' }),
    entry('asking', { status: 'waiting_permission' }),
  ];
  expect(chosenEntries(entries, new Set(['old', 'live', 'asking', 'gone'])).map((item) => item.id)).toEqual(['old']);
  const title = (item: ConversationStorageEntry) => (item.id === 'old' ? 'Fix the build' : 'Untitled conversation');
  expect(visibleEntries(entries, title, 'build', 'oldest').map((item) => item.id)).toEqual(['old']);
  expect(visibleEntries(entries, title, 'SITE', 'oldest').map((item) => item.id)).toEqual(['big']);
  expect(visibleEntries(entries, title, '', 'largest')[0]?.id).toBe('big');
  expect(visibleEntries(entries, title, '', 'oldest')[0]?.id).toBe('old');
});

test('private conversations are never listed nor sent', async () => {
  const { model, api } = setup([entry('a'), entry('secret', { ephemeral: true }), entry('known-private')], {}, (id) => id === 'known-private');
  await model.refresh();
  expect(model.state.get().entries.map((item) => item.id)).toEqual(['a']);
  await model.clean(['a', 'secret', 'known-private']);
  expect(api.cleanupConversations).toHaveBeenCalledWith(['a']);
});

test('a manual cleanup goes in batches, forgets each batch and reports the total', async () => {
  const entries = Array.from({ length: 501 }, (_, index) => entry(`c${index}`));
  const { model, api, notices, forgotten } = setup(entries, {
    cleanupConversations: jest.fn(async (ids: string[]) => ({
      deleted: ids.filter((id) => id !== 'c1'), skipped: ids.includes('c1') ? [{ conversationId: 'c1', code: 'CONFLICT', message: 'busy' }] : [], freedBytes: 100,
    })),
  });
  await model.refresh();
  await expect(model.clean(entries.map((item) => item.id))).resolves.toBe(true);
  expect(api.cleanupConversations).toHaveBeenCalledTimes(2);
  expect(forgotten.map((ids) => ids.length)).toEqual([499, 1]);
  expect(notices.map((notice) => notice.status)).toEqual(['success', 'warning']);
  // The list is read again afterwards.
  expect(api.getHistoryStorage).toHaveBeenCalledTimes(2);
  expect(model.state.get().busy).toBeUndefined();
});

test('a failing later batch keeps what earlier batches deleted', async () => {
  const entries = Array.from({ length: 600 }, (_, index) => entry(`c${index}`));
  let calls = 0;
  const { model, notices, forgotten } = setup(entries, {
    cleanupConversations: jest.fn(async (ids: string[]) => {
      calls += 1;
      if (calls > 1) throw new Error('backend went away');
      return { deleted: ids, skipped: [], freedBytes: 1 };
    }),
  });
  await model.refresh();
  await expect(model.clean(entries.map((item) => item.id))).resolves.toBe(false);
  expect(forgotten).toHaveLength(1);
  expect(notices.map((notice) => notice.status)).toEqual(['success', 'danger']);
  expect(notices[1]?.title).toBe('backend went away');
});

test('running the policy forgets what it deleted', async () => {
  const { model, forgotten, notices } = setup([entry('old')]);
  await model.refresh();
  await expect(model.runPolicy()).resolves.toBe(true);
  expect(forgotten).toEqual([['old']]);
  expect(notices[0]?.status).toBe('success');
});

test('a backend without the history routes asks for an update; one without the policy hides it', async () => {
  const old = setup([], { getHistoryStorage: jest.fn(async () => { throw notFound(); }) });
  await old.model.refresh();
  expect(old.model.state.get()).toMatchObject({ unsupported: true, loading: false });
  expect(old.notices).toEqual([]);

  const noPolicy = setup([entry('a')], { getHistoryCleanupPolicy: jest.fn(async () => { throw notFound(); }) });
  await noPolicy.model.refresh();
  expect(noPolicy.model.state.get()).toMatchObject({ unsupported: false, policy: null });
  await expect(noPolicy.model.runPolicy()).resolves.toBe(false);
});

test('a read that lands after dispose is dropped', async () => {
  const { model } = setup([entry('a')]);
  const pending = model.refresh();
  model.dispose();
  await pending;
  expect(model.state.get().entries).toEqual([]);
});
