import type { HistoryWireEvent } from '@todex/protocol/historyEncryption';
import type { KeyValueStore } from '../platform/storage';
import { HISTORY_CACHE_FLUSH_DELAY_MS, HistoryTailCache, type HistoryCacheFiles } from './historyCache';

/** An encrypted wire event: only the envelope is readable. */
const sealed = (sequence: number, conversationId = 'c1'): HistoryWireEvent => ({
  eventId: `e${sequence}`, conversationId, sequence, type: 'message.delta',
  payload: { turnId: 't', $enc: { v: 1, kid: 'k', c: 1, n: sequence, s: `summary${sequence}`, f: `full${sequence}` } },
});
const plain = (sequence: number): HistoryWireEvent => ({ eventId: `e${sequence}`, conversationId: 'c1', sequence, type: 'message.delta', payload: { text: 'hello' } });

function memoryFiles() {
  const files = new Map<string, string>();
  const store: HistoryCacheFiles = {
    read: async (path) => files.get(path) ?? null,
    write: async (path, text) => { files.set(path, text); },
    remove: async (path) => {
      for (const key of [...files.keys()]) if (key === path || key.startsWith(`${path}/`)) files.delete(key);
    },
  };
  return { files, store };
}

function setup(limits: { conversations?: number; bytes?: number } = {}) {
  const { files, store } = memoryFiles();
  const settings = new Map<string, unknown>();
  const kv: KeyValueStore = { getJson: async (key) => settings.get(key) ?? null, setJson: async (key, value) => { settings.set(key, value); }, remove: async (key) => { settings.delete(key); } };
  let now = 1_000;
  const cache = new HistoryTailCache(store, kv, () => now, limits.conversations, limits.bytes);
  cache.setRecipientResolver(async () => 'rid1');
  const write = async () => {
    jest.advanceTimersByTime(HISTORY_CACHE_FLUSH_DELAY_MS);
    for (let index = 0; index < 50; index += 1) await Promise.resolve();
    await cache.flushAll();
  };
  return { cache, files, write, tick: (ms: number) => { now += ms; } };
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('a captured window is written as received ciphertext and read back, summary detail only', async () => {
  const { cache, files, write } = setup();
  cache.capture('b1', 'c1', [sealed(1), sealed(2), sealed(3)], { fr1: { kid: 'k' }, unused: {} }, { start: true });
  await write();
  const text = [...files.entries()].find(([path]) => path.includes('/tails/'))?.[1] ?? '';
  expect(text).toContain('summary2');
  // The full ciphertext goes when a summary one exists; nothing is decrypted.
  expect(text).not.toContain('full2');
  expect(text).not.toContain('hello');
  const tail = await cache.read('b1', 'c1');
  expect(tail?.events.map((event) => event.sequence)).toEqual([1, 2, 3]);
  expect(tail?.frames).toEqual({});
});

test('events that do not start a window are not captured, unless a tail is being captured', async () => {
  const { cache, write } = setup();
  cache.capture('b1', 'c1', [sealed(5)], undefined);
  await write();
  expect(await cache.read('b1', 'c1')).toBeNull();
  cache.capture('b1', 'c1', [sealed(5)], undefined, { start: true });
  cache.capture('b1', 'c1', [sealed(6)], undefined);
  await write();
  expect((await cache.read('b1', 'c1'))?.events.map((event) => event.sequence)).toEqual([5, 6]);
});

test('plaintext and private conversations are never written, and what was captured before goes', async () => {
  const { cache, files, write } = setup();
  cache.capture('b1', 'c1', [sealed(1)], undefined, { start: true });
  await write();
  cache.capture('b1', 'c1', [plain(2)], undefined);
  await write();
  expect([...files.values()].some((text) => text.includes('hello'))).toBe(false);
  expect(await cache.read('b1', 'c1')).toBeNull();

  cache.exclude('b1', 'c2');
  cache.capture('b1', 'c2', [sealed(1, 'c2')], undefined, { start: true });
  await write();
  expect(await cache.read('b1', 'c2')).toBeNull();
});

test('beyond the limit the least recently used conversation goes', async () => {
  const { cache, write, tick } = setup({ conversations: 2 });
  for (const id of ['a', 'b']) {
    cache.capture('b1', id, [sealed(1, id)], undefined, { start: true });
    tick(10);
  }
  await write();
  // Reading `a` makes `b` the least recently used.
  tick(10);
  await cache.read('b1', 'a');
  tick(10);
  cache.capture('b1', 'c', [sealed(1, 'c')], undefined, { start: true });
  await write();
  expect(await cache.read('b1', 'a')).not.toBeNull();
  expect(await cache.read('b1', 'b')).toBeNull();
  expect(await cache.read('b1', 'c')).not.toBeNull();
  expect(cache.status.get().conversations).toBe(2);
});

test('a deleted conversation, a forgotten backend and switching the cache off leave nothing', async () => {
  const { cache, files, write } = setup();
  cache.capture('b1', 'c1', [sealed(1)], undefined, { start: true });
  cache.capture('b1', 'c2', [sealed(1, 'c2')], undefined, { start: true });
  cache.capture('b2', 'c3', [sealed(1, 'c3')], undefined, { start: true });
  await write();
  await cache.writeList('b1', { v: 1, conversations: [] });

  await cache.forgetConversation('b1', 'c1');
  expect(await cache.read('b1', 'c1')).toBeNull();
  expect(await cache.read('b1', 'c2')).not.toBeNull();

  await cache.forgetBackend('b1');
  expect(await cache.read('b1', 'c2')).toBeNull();
  expect(await cache.readList('b1')).toBeNull();
  expect(await cache.read('b2', 'c3')).not.toBeNull();

  await cache.setEnabled(false);
  expect([...files.keys()].filter((path) => path !== 'index.json')).toEqual([]);
  expect(cache.status.get()).toEqual({ enabled: false, conversations: 0, bytes: 0 });
});

test('a conversation the backend no longer lists is dropped', async () => {
  const { cache, write } = setup();
  cache.capture('b1', 'c1', [sealed(1)], undefined, { start: true });
  cache.capture('b1', 'c2', [sealed(1, 'c2')], undefined, { start: true });
  await write();
  await cache.retainConversations('b1', new Set(['c2']));
  expect(await cache.read('b1', 'c1')).toBeNull();
  expect(await cache.read('b1', 'c2')).not.toBeNull();
});

test('stored wraps answer without a round trip; missing ones are fetched and kept', async () => {
  const { cache } = setup();
  const wrap = (kid: string) => ({ rid: 'rid1', kemCt: `ct-${kid}`, wrapped: `w-${kid}` });
  const fetch = jest.fn(async (request: { kids: string[] }) => Object.fromEntries(request.kids.map((kid) => [kid, wrap(kid)])));
  const fetcher = cache.wrapsFetcher('b1', fetch);
  expect(await fetcher({ conversationId: 'c1', kids: ['k1'], rid: 'rid1' })).toEqual({ k1: wrap('k1') });
  for (let index = 0; index < 20; index += 1) await Promise.resolve();
  expect(await fetcher({ conversationId: 'c1', kids: ['k1', 'k2'], rid: 'rid1' })).toEqual({ k1: wrap('k1'), k2: wrap('k2') });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[1]?.[0].kids).toEqual(['k2']);
});
