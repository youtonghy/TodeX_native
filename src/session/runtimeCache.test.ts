import { createConversationRuntime } from '@todex/protocol/conversationRuntime';
import { ConversationRuntimeCache } from './runtimeCache';

function sampleEntry(id: string, floor = 0) {
  return {
    runtime: createConversationRuntime(id, 'ws1', floor),
    floor,
    hasEarlier: floor > 0,
    savedAt: 1_000,
  };
}

test('evicts the least recently used conversation past capacity', () => {
  const cache = new ConversationRuntimeCache(2);
  cache.set('b1', 'c1', sampleEntry('c1'));
  cache.set('b1', 'c2', sampleEntry('c2'));
  // Touch c1 so c2 becomes oldest.
  expect(cache.get('b1', 'c1')?.runtime.conversationId).toBe('c1');
  cache.set('b1', 'c3', sampleEntry('c3'));
  expect(cache.get('b1', 'c2')).toBeNull();
  expect(cache.get('b1', 'c1')?.runtime.conversationId).toBe('c1');
  expect(cache.get('b1', 'c3')?.runtime.conversationId).toBe('c3');
});

test('forgets one conversation or an entire backend cleanly', () => {
  const cache = new ConversationRuntimeCache(5);
  cache.set('b1', 'c1', sampleEntry('c1'));
  cache.set('b1', 'c2', sampleEntry('c2'));
  cache.set('b2', 'c1', sampleEntry('c1'));

  cache.forgetConversation('b1', 'c1');
  expect(cache.get('b1', 'c1')).toBeNull();
  expect(cache.get('b1', 'c2')).not.toBeNull();

  cache.forgetBackend('b1');
  expect(cache.get('b1', 'c2')).toBeNull();
  expect(cache.get('b2', 'c1')).not.toBeNull();
});
