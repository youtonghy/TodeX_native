import type { ConversationManifest } from '@todex/protocol/v2';
import { DeletionWatcher, listPresence } from './conversationPresence';
import type { BackendConversations, ConversationItem } from './conversations';

const manifest: ConversationManifest = { schemaVersion: 3, id: 'c1', provider: 'codex', ownerId: 'o', workspace: '/w', status: 'idle', lastSequence: 3, createdAt: '', updatedAt: '' };
const item = (id: string, ephemeral = false): ConversationItem => ({
  backendId: 'b1', id, workspaceId: 'w', title: '', provider: 'codex', status: 'idle', lastSequence: 3,
  createdAt: 0, updatedAt: 0, legacyPlaintext: false, ephemeral, manifest: { ...manifest, id },
});
const list = (conversations: ConversationItem[], extra: Partial<BackendConversations> = {}): BackendConversations => ({
  workspaces: [], conversations, loading: false, error: '', loadedAt: 1, ...extra,
});

test('presence waits for the backend: no list, a cached list or a draft is unknown', () => {
  expect(listPresence(undefined, 'c1')).toBe('unknown');
  expect(listPresence(list([item('c1')]), undefined)).toBe('unknown');
  expect(listPresence(list([], { loadedAt: 0 }), 'c1')).toBe('unknown');
  expect(listPresence(list([], { fromCache: true }), 'c1')).toBe('unknown');
  expect(listPresence(list([item('c1')]), 'c1')).toBe('listed');
  expect(listPresence(list([item('c1', true)]), 'c1')).toBe('private');
  expect(listPresence(list([]), 'c1')).toBe('missing');
});

test('a conversation counts as deleted elsewhere only once it was seen listed, and once', () => {
  const watcher = new DeletionWatcher();
  // A draft just created, not in the list yet.
  expect(watcher.update('missing')).toBe(false);
  expect(watcher.update('unknown')).toBe(false);
  expect(watcher.update('listed')).toBe(false);
  // A reconnect shows the cached list first: not a deletion.
  expect(watcher.update('unknown')).toBe(false);
  expect(watcher.update('missing')).toBe(true);
  expect(watcher.update('missing')).toBe(false);
});

test('a private conversation that leaves the list is not reported as deleted', () => {
  const watcher = new DeletionWatcher();
  expect(watcher.update('private')).toBe(false);
  expect(watcher.update('missing')).toBe(false);
});
