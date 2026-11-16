import type { UsageRecord } from '@todex/protocol/mobileParity';
import type { ConversationManifest } from '@todex/protocol/v2';
import type { KeyValueStore } from '../platform/storage';
import type { ConversationItem, ConversationStatus } from './conversations';
import { DEFAULT_HOME_LAYOUT, HomeLayout, normalizeHomeLayout } from './homeLayout';
import { homeSummary } from './homeSummary';
import { UsageLog } from './usageLog';

function memory(initial: Record<string, unknown> = {}): KeyValueStore & { data: Record<string, unknown> } {
  const data = { ...initial };
  return { data, getJson: async (key) => data[key] ?? null, setJson: async (key, value) => { data[key] = value; }, remove: async (key) => { delete data[key]; } };
}

const NOW = new Date(2026, 10, 13, 15, 0).getTime();
const YESTERDAY = NOW - 86_400_000;

function item(id: string, status: ConversationStatus, extra: Partial<ConversationItem> = {}): ConversationItem {
  const manifest: ConversationManifest = { schemaVersion: 3, id, provider: 'codex', ownerId: 'o', workspace: '/w', status, lastSequence: 5, createdAt: '', updatedAt: '' };
  return { backendId: 'b', id, workspaceId: 'w', title: id, provider: 'codex', status, lastSequence: 5, createdAt: YESTERDAY, updatedAt: YESTERDAY, legacyPlaintext: false, ephemeral: false, manifest, ...extra };
}

const usage = (id: string, conversationId: string, at: number, tokens: number, turnId?: string): UsageRecord => ({
  id, conversationId, provider: 'codex', model: 'm', inputTokens: tokens, outputTokens: 0, cachedInputTokens: 0, cacheWriteTokens: 0, updatedAt: at, ...(turnId ? { turnId } : {}),
});

test('home sorts conversations into running and waiting, and counts today from usage and updates', () => {
  const summary = homeSummary({
    conversations: [
      item('run', 'running', { updatedAt: NOW - 10 }),
      item('ask', 'waiting_permission'),
      item('bad', 'failed'),
      item('seenBad', 'interrupted'),
      item('newBad', 'failed', { lastSequence: 7 }),
      item('stopped', 'interrupted', { lastSequence: 7 }),
      item('new', 'idle'),
      item('read', 'idle'),
      item('secret', 'running', { ephemeral: true }),
      item('today', 'idle', { updatedAt: NOW - 1000 }),
    ],
    seen: { 'b:new': 2, 'b:read': 5, 'b:today': 5, 'b:seenBad': 5, 'b:newBad': 5, 'b:stopped': 5 },
    usage: { b: [usage('u1', 'run', NOW - 100, 30, 't1'), usage('u2', 'run', NOW - 50, 20, 't2'), usage('u3', 'read', YESTERDAY, 99), usage('u4', 'secret', NOW, 7)] },
    now: NOW,
  });
  expect(summary.running.map((entry) => entry.id)).toEqual(['run']);
  // As on the desktop, only `failed` is an issue, cleared once read past it; `interrupted` reads as
  // unread. A conversation never opened on this device ('bad') gets no marker: it may be read elsewhere.
  expect(summary.waiting.map((entry) => [entry.item.id, entry.reason])).toEqual([['ask', 'permission'], ['newBad', 'issue'], ['stopped', 'unread'], ['new', 'unread']]);
  expect(summary.today.map((row) => [row.item.id, row.turns, row.tokens])).toEqual([['run', 2, 50], ['today', 0, 0]]);
  // Private conversations and other days do not count.
  expect(summary.todayTokens).toBe(50);
});

test('the usage log keeps changed records per backend, skips private ones and survives a restart', async () => {
  const kv = memory();
  jest.useFakeTimers();
  const log = new UsageLog(kv);
  log.record('b', 'c1', [usage('u1', 'x', NOW, 10)], false);
  const first = log.byBackend.get();
  log.record('b', 'c1', [usage('u1', 'x', NOW, 10)], false);
  expect(log.byBackend.get()).toBe(first);
  log.record('b', 'c2', [usage('u9', 'c2', NOW, 5)], true);
  expect(log.byBackend.get().b.map((record) => [record.id, record.conversationId])).toEqual([['u1', 'c1']]);
  jest.advanceTimersByTime(2_000);
  jest.useRealTimers();
  const reloaded = new UsageLog(kv);
  await reloaded.hydrate();
  expect(reloaded.byBackend.get().b.map((record) => record.id)).toEqual(['u1']);
});

test('home cards move among the shown ones, resize, hide, come back at the end and reset', async () => {
  const kv = memory();
  const layout = new HomeLayout(kv);
  layout.move('running-count', -1);
  expect(layout.layout.get()).toEqual(DEFAULT_HOME_LAYOUT);
  layout.hide('waiting-count');
  layout.move('running-count', 1);
  expect(layout.layout.get().slice(0, 3).map((item) => item.id)).toEqual(['today-count', 'waiting-count', 'running-count']);
  layout.setSpan('today', 9);
  layout.show('waiting-count');
  const shown = layout.layout.get();
  expect(shown[shown.length - 1]).toEqual({ id: 'waiting-count', span: 1 });
  expect(shown.find((entry) => entry.id === 'today')?.span).toBe(4);
  const reloaded = new HomeLayout(kv);
  await reloaded.hydrate();
  expect(reloaded.layout.get()).toEqual(shown);
  reloaded.reset();
  expect(reloaded.layout.get()).toEqual(DEFAULT_HOME_LAYOUT);
  expect(normalizeHomeLayout([{ id: 'nope' }, { id: 'today', span: 0 }])[0]).toEqual({ id: 'today', span: 1 });
});
