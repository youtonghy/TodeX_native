import type { HistoryCleanupPolicyResponse, NativeHistoryProviderInfo, NativeHistorySession } from '@todex/protocol/v2';
import {
  NativeHistory,
  chosenSessions,
  cleanupNotices,
  formatStorageBytes,
  isLocked,
  nextPolicy,
  visibleSessions,
  withCurrent,
  type CleanupNotice,
  type NativeHistoryApi,
} from './nativeHistory';

const session = (id: string, patch: Partial<NativeHistorySession> = {}): NativeHistorySession => ({
  id, title: id, cwd: '/w/app', createdAt: null, updatedAt: '2026-01-01T00:00:00Z', bytes: 100, referencedBy: [], running: false, ...patch,
});

const sessions = [
  session('old', { updatedAt: '2025-01-01T00:00:00Z', bytes: 10 }),
  session('big', { updatedAt: '2025-06-01T00:00:00Z', bytes: 5000 }),
  session('live', { running: true }),
  session('resumed', { referencedBy: ['conv-1'] }),
];

const info: NativeHistoryProviderInfo = {
  provider: 'claude-code', available: true, root: '/home/.claude/projects', sessionCount: 4, totalBytes: 5310, measuredAt: '2026-01-01T00:00:00Z',
  capabilities: { view: true, sizes: true }, native: { cleanupPeriodDays: 30, settingsPath: '/home/.claude/settings.json' },
};
const policy: HistoryCleanupPolicyResponse = { policy: { enabled: true, maxAgeDays: 30, maxTotalBytes: null }, lastRun: null, nextRunAt: null };

function fakeApi(): NativeHistoryApi {
  return {
    listNativeHistoryProviders: jest.fn(async () => ({ providers: [info] })),
    listNativeHistorySessions: jest.fn(async () => ({ provider: 'claude-code' as const, root: info.root, totalBytes: 5310, count: 4, measuredAt: info.measuredAt, sessions })),
    getNativeHistoryTranscript: jest.fn(async () => ({ provider: 'claude-code' as const, id: 'old', title: null, cwd: null, totalMessages: 0, truncated: false, messages: [] })),
    cleanupNativeHistory: jest.fn(async (_provider, ids: string[]) => ({ deleted: ids, skipped: [], freedBytes: 2048 })),
    getNativeHistoryPolicy: jest.fn(async () => policy),
    updateNativeHistoryPolicy: jest.fn(async (_provider, next) => ({ ...policy, policy: next })),
    runNativeHistoryPolicy: jest.fn(async () => ({ deleted: [], skipped: [{ conversationId: 'live', code: 'RUNNING', message: '' }], freedBytes: 0, lastRun: { at: '', trigger: 'manual' as const, deleted: 0, freedBytes: 0, error: null } })),
    updateClaudeNativeRetention: jest.fn(async (days: number | null) => ({ cleanupPeriodDays: days, settingsPath: '/home/.claude/settings.json' })),
  };
}

test('running sessions and those a TodeX conversation resumes are locked', () => {
  expect(sessions.filter(isLocked).map((entry) => entry.id)).toEqual(['live', 'resumed']);
  expect(chosenSessions(sessions, new Set(['old', 'live', 'resumed', 'gone'])).map((entry) => entry.id)).toEqual(['old']);
});

test('search and sort', () => {
  expect(visibleSessions(sessions, '', 'oldest', true).map((entry) => entry.id).slice(0, 2)).toEqual(['old', 'big']);
  expect(visibleSessions(sessions, '', 'largest', true)[0]?.id).toBe('big');
  // Without sizes the size sort is not offered; it falls back to oldest first.
  expect(visibleSessions(sessions, '', 'largest', false)[0]?.id).toBe('old');
  expect(visibleSessions(sessions, 'RESUMED', 'newest', true).map((entry) => entry.id)).toEqual(['resumed']);
});

test('a policy without thresholds turns itself off; saved values outside the presets stay offered', () => {
  expect(nextPolicy(policy.policy, { maxAgeDays: null })).toEqual({ enabled: false, maxAgeDays: null, maxTotalBytes: null });
  expect(nextPolicy(policy.policy, { maxTotalBytes: 1024 })).toEqual({ enabled: true, maxAgeDays: 30, maxTotalBytes: 1024 });
  expect(withCurrent([7, 30], 10)).toEqual([7, 10, 30]);
  expect(withCurrent([7, 30], null)).toEqual([7, 30]);
  expect(formatStorageBytes(512)).toBe('512 B');
  expect(formatStorageBytes(1536)).toBe('1.5 KB');
});

test('cleanup reports removals and skips', () => {
  expect(cleanupNotices({ deleted: ['a'], skipped: [], freedBytes: 2048 })).toEqual([{ status: 'success', title: 'Cleaned 1 session, freed 2 KB' }]);
  expect(cleanupNotices({ deleted: [], skipped: [], freedBytes: 0 })).toEqual([{ status: 'success', title: 'Nothing to clean up' }]);
  expect(cleanupNotices({ deleted: [], skipped: [{ conversationId: 'x', code: 'RUNNING', message: '' }], freedBytes: 0 }).map((notice) => notice.status)).toEqual(['warning']);
});

test('cleaning sends only unlocked sessions, then reads the list again', async () => {
  const api = fakeApi();
  const notices: CleanupNotice[] = [];
  const history = new NativeHistory(() => api, 'claude-code', (notice) => notices.push(notice));
  await history.refresh();
  expect(history.state.get()).toMatchObject({ loading: false, totalBytes: 5310, info: { root: '/home/.claude/projects' } });
  await expect(history.clean(['old', 'live', 'resumed'])).resolves.toBe(true);
  expect(api.cleanupNativeHistory).toHaveBeenCalledWith('claude-code', ['old']);
  expect(api.listNativeHistorySessions).toHaveBeenCalledTimes(2);
  // Nothing cleanable: no request.
  await expect(history.clean(['live'])).resolves.toBe(false);
  expect(api.cleanupNativeHistory).toHaveBeenCalledTimes(1);
  expect(notices[0]).toEqual({ status: 'success', title: 'Cleaned 1 session, freed 2 KB' });
});

test('policy, run and Claude retention saves', async () => {
  const api = fakeApi();
  const notices: CleanupNotice[] = [];
  const history = new NativeHistory(() => api, 'claude-code', (notice) => notices.push(notice));
  await history.refresh();
  await expect(history.savePolicy({ maxAgeDays: null })).resolves.toBe(true);
  expect(api.updateNativeHistoryPolicy).toHaveBeenCalledWith('claude-code', { enabled: false, maxAgeDays: null, maxTotalBytes: null });
  // The run needs a threshold.
  await expect(history.runPolicy()).resolves.toBe(false);
  await history.savePolicy({ maxTotalBytes: 1024 });
  await expect(history.runPolicy()).resolves.toBe(true);
  expect(notices.at(-1)).toMatchObject({ status: 'warning' });
  await history.saveRetention(null);
  expect(history.state.get().info?.native?.cleanupPeriodDays).toBeNull();
  api.updateNativeHistoryPolicy = jest.fn(async () => { throw new Error('refused'); });
  await expect(history.savePolicy({ enabled: false })).resolves.toBe(false);
  expect(notices.at(-1)).toEqual({ status: 'danger', title: 'refused' });
  expect(history.state.get().busy).toBeUndefined();
});
