import { applyConversationRuntimeEvents, createConversationRuntime } from '@todex/protocol/conversationRuntime';
import type { ConversationEvent } from '@todex/protocol/v2';
import { buildChatItems } from './chatItems';

const event = (sequence: number, type: string, payload: Record<string, unknown> = {}): ConversationEvent => ({
  schemaVersion: 2, eventId: `e${sequence}`, conversationId: 'c', sequence, time: '2026-10-01T00:00:00Z', type, payload,
});

const project = (...events: ConversationEvent[]) => applyConversationRuntimeEvents(createConversationRuntime('c', 'w'), events).state;

test('messages and folded steps come out newest first; a running turn shows the replying row', () => {
  const running = project(
    event(1, 'message.created', { text: 'list files', turnId: 't', role: 'user' }),
    event(2, 'turn.started', { turnId: 't' }),
    event(3, 'tool.started', { turnId: 't', toolCallId: 'x', toolName: 'ls' }),
  );
  const items = buildChatItems(running, { hasEarlier: true });
  expect(items[items.length - 1]).toEqual({ type: 'loadEarlier', id: 'load-earlier' });
  const kinds = items.map((item) => item.type);
  expect(kinds).toContain('executionGroup');
  const group = items.find((item) => item.type === 'executionGroup');
  expect(group?.type === 'executionGroup' && group.active).toBe(true);

  const done = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'message.delta', { text: 'Done.', turnId: 't' }),
    event(3, 'turn.completed', { turnId: 't' }),
  );
  const finished = buildChatItems(done, { hasEarlier: false });
  expect(finished.some((item) => item.type === 'replying' || item.type === 'loadEarlier')).toBe(false);
  const reply = finished.find((item) => item.type === 'entry' && item.entry.kind === 'incoming');
  expect(reply?.type === 'entry' && reply.entry.subtitle).toBe('Done.');
  expect(reply?.type === 'entry' && reply.lastOfTurn).toBe(true);
});

test('steps split by a message in the same turn get distinct row ids', () => {
  const runtime = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'tool.started', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(3, 'tool.completed', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(4, 'message.delta', { text: 'Looking further.', turnId: 't' }),
    event(5, 'tool.started', { turnId: 't', toolCallId: 'b', toolName: 'cat' }),
    event(6, 'tool.completed', { turnId: 't', toolCallId: 'b', toolName: 'cat' }),
    event(7, 'turn.completed', { turnId: 't' }),
  );
  const items = buildChatItems(runtime, { hasEarlier: false });
  const groups = items.filter((item) => item.type === 'executionGroup');
  expect(groups).toHaveLength(2);
  const ids = items.map((item) => item.id);
  expect(new Set(ids).size).toBe(ids.length);
  // The turn's first group keeps the protocol's id, so its expanded state stays put.
  expect(groups[1]?.id).toBe('execution-group-c-t');
  expect(groups[0]?.id).toBe('execution-group-c-t#2');
});

test('while a turn runs only its latest step group spins; earlier ones read as done', () => {
  const runtime = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'tool.started', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(3, 'tool.completed', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(4, 'message.delta', { text: 'Looking further.', turnId: 't' }),
    event(5, 'tool.started', { turnId: 't', toolCallId: 'b', toolName: 'cat' }),
  );
  const groups = buildChatItems(runtime, { hasEarlier: false }).filter((item) => item.type === 'executionGroup');
  // Newest first: the group still working, then the finished one.
  expect(groups.map((item) => item.type === 'executionGroup' && item.active)).toEqual([true, false]);

  // Once the reply streams after the last group, no group spins.
  const replying = project(
    event(1, 'turn.started', { turnId: 't' }),
    event(2, 'tool.started', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(3, 'tool.completed', { turnId: 't', toolCallId: 'a', toolName: 'ls' }),
    event(4, 'message.delta', { text: 'Here is the list', turnId: 't' }),
  );
  const items = buildChatItems(replying, { hasEarlier: false });
  expect(items.some((item) => item.type === 'executionGroup' && item.active)).toBe(false);
});
