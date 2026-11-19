import type { FollowUpQueueState } from '@todex/protocol/conversationRuntime';
import { formatScheduleTime } from './schedules';

// Ported from the desktop's session/sessionRateLimit.ts and the pause rules of
// components/ConversationControls.tsx: the backend holds a conversation's
// follow-up queue, and its snapshot alone says why the queue waits.

/** Item id prefix of the continuation a daemon inserts at the head when a turn fails on an exhausted plan window. */
export const BACKEND_RATE_LIMIT_CONTINUE_PREFIX = 'rate-limit-continue-';

/**
 * Rate-limit state from the queue snapshot (never from provider error text):
 * `waiting` when paused `rate_limited`, so the daemon starts the head by
 * itself at `resumeAt` (epoch ms, NaN when unknown); `continues` when the head
 * is the daemon's continuation of a failed prompt.
 */
export function backendRateLimitState(queue: FollowUpQueueState | undefined): { waiting: boolean; resumeAt: number; continues: boolean } {
  const waiting = Boolean(queue?.paused && queue.pauseReason === 'rate_limited');
  return {
    waiting,
    resumeAt: waiting && queue ? Date.parse(queue.resumeAt) : Number.NaN,
    continues: queue?.items[0]?.id.startsWith(BACKEND_RATE_LIMIT_CONTINUE_PREFIX) === true,
  };
}

/** Pause reasons the queue card names; anything else reads as `other`. */
export const QUEUE_PAUSE_REASONS = ['user', 'turn_failed', 'turn_cancelled', 'turn_interrupted', 'start_failed', 'daemon_restarted', 'rate_limited'] as const;
export type QueuePauseReason = typeof QUEUE_PAUSE_REASONS[number] | 'other';

function knownReason(reason: string): reason is typeof QUEUE_PAUSE_REASONS[number] {
  return (QUEUE_PAUSE_REASONS as readonly string[]).includes(reason);
}

/** What the queue card offers (the desktop's `ConversationControls`). */
export type QueueControls = {
  /** Why the queue waits; null while it sends as turns finish. */
  pauseReason: QueuePauseReason | null;
  /** The rate-limit reset, formatted; '—' when unknown. */
  resetLabel: string;
  /** A pause the user asked for can be lifted mid-turn; other pauses wait until the agent is idle; a rate limit lifts by itself. */
  canResume: boolean;
  canPause: boolean;
};

export function queueControls(queue: FollowUpQueueState, running: boolean, canPauseBackend: boolean): QueueControls {
  const pauseReason: QueuePauseReason | null = queue.paused ? (knownReason(queue.pauseReason) ? queue.pauseReason : 'other') : null;
  const resumeAt = pauseReason === 'rate_limited' ? Date.parse(queue.resumeAt) : Number.NaN;
  return {
    pauseReason,
    resetLabel: Number.isFinite(resumeAt) ? formatScheduleTime(new Date(resumeAt)) : '—',
    canResume: pauseReason !== null && pauseReason !== 'rate_limited' && (!running || pauseReason === 'user'),
    canPause: canPauseBackend && pauseReason === null && queue.items.length > 0,
  };
}
