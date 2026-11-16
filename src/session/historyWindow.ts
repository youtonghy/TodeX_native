import type { ConversationEvent } from '@todex/protocol/v2';

// Where a loaded history window may start. The backend pages the journal by
// event sequence only, so the phone completes turns itself: a window grows
// until it holds a user message, then starts at that message's turn so the
// screen shows whole exchanges (the prompt, its steps and the reply) instead
// of the tail of an earlier one.

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** A prompt the user sent (the protocol projects it as an `outgoing` row). */
export function isUserMessageEvent(event: ConversationEvent): boolean {
  if ((event.normalizedType ?? event.type) !== 'message.created' && event.type !== 'message.created') return false;
  const payload = record(event.payload);
  const role = (text(payload?.role) || text(record(payload?.message)?.role)).toLowerCase();
  return role === 'user' || role === 'human';
}

function turnIdOf(event: ConversationEvent): string {
  const payload = record(event.payload);
  if (!payload || payload.scope === 'session') return '';
  return text(payload.turnId) || text(payload.turn_id);
}

export function hasUserMessage(events: readonly ConversationEvent[]): boolean {
  return events.some(isUserMessageEvent);
}

/**
 * The floor that makes `events` (sorted by sequence, all above `floor`) start
 * at the turn of their oldest user message, so the partial turn below it stays
 * unloaded. Without a user message the floor stays.
 */
export function turnStartFloor(events: readonly ConversationEvent[], floor: number): number {
  const prompt = events.find(isUserMessageEvent);
  if (!prompt) return floor;
  const turnId = turnIdOf(prompt);
  let start = prompt.sequence;
  if (turnId) {
    for (const event of events) {
      if (event.sequence >= start) break;
      if (turnIdOf(event) === turnId) start = event.sequence;
    }
  }
  return Math.max(floor, start - 1);
}
