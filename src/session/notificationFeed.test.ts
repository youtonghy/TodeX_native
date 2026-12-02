import type { KeyValueStore } from '../platform/storage';
import { FEED_LIMIT, NotificationFeed } from './notificationFeed';

function memory(initial: Record<string, unknown> = {}): KeyValueStore & { data: Record<string, unknown> } {
  const data = { ...initial };
  return { data, getJson: async (key) => data[key] ?? null, setJson: async (key, value) => { data[key] = value; }, remove: async (key) => { delete data[key]; } };
}

const flush = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

test('stores conversation entries without their content and never private ones', async () => {
  const kv = memory();
  let now = 1_000_000;
  const feed = new NotificationFeed(kv, () => now);
  feed.add({ kind: 'system', status: 'error', title: 'Upload failed', description: 'Too large' });
  now += 1;
  feed.add({ kind: 'conversation', status: 'success', title: 'Fix the build', description: 'Done', backendId: 'b1', conversationId: 'c1' });
  now += 1;
  feed.add({ kind: 'conversation', status: 'success', title: 'Private reply', description: '', backendId: 'b1', conversationId: 'p1', ephemeral: true });
  await flush();
  // In memory the newest come first, with their text.
  expect(feed.items.get().map((item) => item.title)).toEqual(['Private reply', 'Fix the build', 'Upload failed']);
  const saved = kv.data['notify.feed.v1'];
  expect(saved).toEqual([
    expect.objectContaining({ kind: 'conversation', title: '', description: '', restored: true, conversationId: 'c1', backendId: 'b1' }),
    expect.objectContaining({ kind: 'system', title: 'Upload failed', description: 'Too large' }),
  ]);

  const restored = new NotificationFeed(kv, () => now);
  await restored.hydrate();
  expect(restored.items.get()).toEqual([
    expect.objectContaining({ title: '', restored: true, read: false }),
    expect.objectContaining({ title: 'Upload failed' }),
  ]);
});

test('skips an identical unread entry within a minute, marks read, forgets gone conversations and keeps the limit', () => {
  let now = 0;
  const feed = new NotificationFeed(memory(), () => now);
  const entry = { kind: 'conversation' as const, status: 'information' as const, title: 'T', description: 'D', backendId: 'b1', conversationId: 'c1' };
  feed.add(entry);
  now = 30_000;
  feed.add(entry);
  expect(feed.items.get()).toHaveLength(1);
  now = 90_000;
  feed.add(entry);
  expect(feed.items.get()).toHaveLength(2);

  const first = feed.items.get()[0];
  if (first) feed.markRead(first.id);
  expect(feed.items.get().map((item) => item.read)).toEqual([true, false]);
  feed.markAllRead();
  expect(feed.items.get().every((item) => item.read)).toBe(true);

  feed.add({ kind: 'conversation', status: 'success', title: 'Other', description: '', backendId: 'b2', conversationId: 'c1' });
  feed.forgetMissing('b1', new Set(['c9']));
  expect(feed.items.get().map((item) => item.backendId)).toEqual(['b2']);
  // A deleted conversation's entries go at once; another backend's same id stays.
  feed.add({ kind: 'conversation', status: 'success', title: 'Gone', description: '', backendId: 'b3', conversationId: 'c1' });
  feed.forgetConversation('b3', 'c1');
  expect(feed.items.get().map((item) => item.backendId)).toEqual(['b2']);

  for (let index = 0; index < FEED_LIMIT + 5; index += 1) {
    now += 1;
    feed.add({ kind: 'system', status: 'neutral', title: `n${index}`, description: '' });
  }
  expect(feed.items.get()).toHaveLength(FEED_LIMIT);
  expect(feed.items.get()[0]?.title).toBe(`n${FEED_LIMIT + 4}`);
});
