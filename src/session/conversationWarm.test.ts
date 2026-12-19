import { CONVERSATION_WARM_INTERVAL_MS, ConversationWarmer, isConversationWarmRequestId } from './conversationWarm';

function setup(sendResult = true) {
  let now = 1_000;
  const sent: { backendId: string; type: string; payload: Record<string, unknown>; idPrefix: string }[] = [];
  const warmer = new ConversationWarmer({
    send: (backendId, type, payload, idPrefix) => {
      sent.push({ backendId, type, payload, idPrefix });
      return sendResult;
    },
    now: () => now,
  });
  return { warmer, sent, advance: (ms: number) => { now += ms; } };
}

describe('ConversationWarmer', () => {
  it('warms a conversation at most once per interval on one connection', () => {
    const { warmer, sent, advance } = setup();
    expect(warmer.warm('b1', 'c1', 1, false)).toBe(true);
    expect(sent).toEqual([{ backendId: 'b1', type: 'conversation.warm', payload: { conversationId: 'c1' }, idPrefix: 'warm' }]);
    advance(CONVERSATION_WARM_INTERVAL_MS - 1);
    expect(warmer.warm('b1', 'c1', 1, false)).toBe(false);
    advance(1);
    expect(warmer.warm('b1', 'c1', 1, false)).toBe(true);
    expect(sent).toHaveLength(2);
  });

  it('warms again on a new connection and keeps conversations and backends apart', () => {
    const { warmer, sent } = setup();
    warmer.warm('b1', 'c1', 1, false);
    expect(warmer.warm('b1', 'c1', 2, false)).toBe(true);
    expect(warmer.warm('b1', 'c2', 2, false)).toBe(true);
    expect(warmer.warm('b2', 'c1', 2, false)).toBe(true);
    expect(sent).toHaveLength(4);
  });

  it('does not warm a busy conversation, a draft, or remember a send that did not go out', () => {
    const { warmer, sent } = setup();
    expect(warmer.warm('b1', 'c1', 1, true)).toBe(false);
    expect(warmer.warm('b1', '', 1, false)).toBe(false);
    expect(sent).toHaveLength(0);

    const closed = setup(false);
    expect(closed.warmer.warm('b1', 'c1', 1, false)).toBe(false);
    expect(closed.warmer.warm('b1', 'c1', 1, false)).toBe(false);
    expect(closed.sent).toHaveLength(2);
  });

  it('recognizes warm request ids', () => {
    expect(isConversationWarmRequestId('warm-abc-123')).toBe(true);
    expect(isConversationWarmRequestId('conversation-prompt-abc')).toBe(false);
    expect(isConversationWarmRequestId(undefined)).toBe(false);
  });

  it('clears warm throttle for restarted conversations so they warm right away', () => {
    const { warmer, sent } = setup();
    expect(warmer.warm('b1', 'c1', 1, false)).toBe(true);
    expect(warmer.warm('b1', 'c2', 1, false)).toBe(true);
    expect(warmer.warm('b1', 'c1', 1, false)).toBe(false);
    warmer.clear('b1', ['c1']);
    expect(warmer.warm('b1', 'c1', 1, false)).toBe(true);
    expect(warmer.warm('b1', 'c2', 1, false)).toBe(false);
    expect(sent).toHaveLength(3);
  });
});
