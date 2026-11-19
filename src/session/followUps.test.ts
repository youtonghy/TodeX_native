import type { FollowUpQueueState } from '@todex/protocol/conversationRuntime';
import { backendRateLimitState, queueControls } from './followUps';

const item = (id: string) => ({ id, text: id, status: 'queued', queuedAt: '', contentCount: 0, skills: [] });
const queue = (patch: Partial<FollowUpQueueState> = {}): FollowUpQueueState => ({ items: [item('a')], paused: false, pauseReason: '', pauseMessage: '', resumeAt: '', ...patch });

test('a queue sending as turns end can be paused; a user pause lifts even mid-turn', () => {
  expect(queueControls(queue(), true, true)).toMatchObject({ pauseReason: null, canPause: true, canResume: false });
  expect(queueControls(queue(), true, false).canPause).toBe(false);
  expect(queueControls(queue({ paused: true, pauseReason: 'user' }), true, true)).toMatchObject({ pauseReason: 'user', canResume: true, canPause: false });
});

test('other pauses resume only while idle; a rate limit lifts by itself at its reset', () => {
  expect(queueControls(queue({ paused: true, pauseReason: 'turn_failed' }), true, true).canResume).toBe(false);
  expect(queueControls(queue({ paused: true, pauseReason: 'turn_failed' }), false, true).canResume).toBe(true);
  expect(queueControls(queue({ paused: true, pauseReason: 'scheduled' }), false, true).pauseReason).toBe('other');
  const limited = queueControls(queue({ paused: true, pauseReason: 'rate_limited', resumeAt: '2026-10-01T05:07:00' }), false, true);
  expect(limited).toMatchObject({ pauseReason: 'rate_limited', canResume: false, resetLabel: '2026-10-01 05:07' });
  expect(queueControls(queue({ paused: true, pauseReason: 'rate_limited' }), false, true).resetLabel).toBe('—');
});

test('the rate-limit state comes from the snapshot alone', () => {
  expect(backendRateLimitState(undefined)).toMatchObject({ waiting: false, continues: false });
  const state = backendRateLimitState(queue({ items: [item('rate-limit-continue-1')], paused: true, pauseReason: 'rate_limited', resumeAt: '2026-10-01T05:00:00Z' }));
  expect(state.waiting).toBe(true);
  expect(state.continues).toBe(true);
  expect(state.resumeAt).toBe(Date.parse('2026-10-01T05:00:00Z'));
});
