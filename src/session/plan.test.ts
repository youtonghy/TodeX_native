import { applyConversationRuntimeEvents, createConversationRuntime } from '@todex/protocol/conversationRuntime';
import { planProgress } from './plan';

const event = (sequence: number, type: string, payload: Record<string, unknown>) => ({
  schemaVersion: 2 as const, eventId: `e${sequence}`, conversationId: 'c', sequence, time: '2026-09-06T00:00:00Z', type, payload,
});

test('a plan.updated becomes rows with the done count, cleared by the next turn', () => {
  let state = applyConversationRuntimeEvents(createConversationRuntime('c', 'w'), [
    event(1, 'turn.started', { turnId: 't1' }),
    event(2, 'plan.updated', { turnId: 't1', explanation: 'Reproduce first', steps: [
      { text: 'Find the cause', status: 'completed' },
      { text: 'Fix it', status: 'in_progress' },
      { text: 'Add a test', status: 'pending' },
    ] }),
  ]).state;
  expect(state.plan?.explanation).toBe('Reproduce first');
  expect(planProgress(state.plan!)).toEqual({
    done: 1, total: 3,
    rows: [
      { key: '0', text: 'Find the cause', state: 'done' },
      { key: '1', text: 'Fix it', state: 'active' },
      { key: '2', text: 'Add a test', state: 'pending' },
    ],
  });
  state = applyConversationRuntimeEvents(state, [event(3, 'turn.started', { turnId: 't2' })]).state;
  expect(state.plan).toBeNull();
});
