import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import {
  buildConversationRenderItems,
  isCollapsibleProgressEntry,
  isVisibleConversationEntry,
  latestIncomingEntryIds,
} from '@todex/protocol/mobileParity';
import type { ChatItem } from '../components/chat/timeline-item';

/**
 * The rows of a chat, newest first (for an inverted list): visible messages
 * and folded step groups as the protocol builds them, a "replying" row while
 * a turn runs without visible output yet, and "load earlier" at the top.
 */
export function buildChatItems(runtime: ConversationRuntime, options: { hasEarlier: boolean }): ChatItem[] {
  // The runtime keeps its timeline newest first; grouping reads it in order.
  const chronological = [...runtime.timeline].reverse()
    .filter((entry) => isVisibleConversationEntry(entry) || isCollapsibleProgressEntry(entry));
  const lastOfTurn = latestIncomingEntryIds(chronological);
  const running = runtime.status === 'running' || runtime.status === 'waitingPermission';
  // The protocol names a step group after its turn, so a turn whose steps a
  // message splits yields one id twice: later ones get `#2`, `#3`, … (the
  // list's keys must be unique; the first keeps its id and expanded state).
  const seen = new Map<string, number>();
  const unique = (id: string) => {
    const count = (seen.get(id) ?? 0) + 1;
    seen.set(id, count);
    return count === 1 ? id : `${id}#${count}`;
  };
  const items: ChatItem[] = buildConversationRenderItems(chronological).map((item): ChatItem => (item.type === 'entry'
    ? { type: 'entry', id: unique(item.entry.id), entry: item.entry, lastOfTurn: lastOfTurn.has(item.entry.id) }
    : {
      type: 'executionGroup',
      id: unique(item.id),
      entries: item.entries,
      active: running && item.entries.some((entry) => entry.turnId === runtime.activeTurnId),
    }));
  const last = items[items.length - 1];
  const streaming = last?.type === 'entry' && last.entry.kind === 'incoming' && last.entry.turnId === runtime.activeTurnId;
  if (running && !streaming && !(last?.type === 'executionGroup' && last.active)) items.push({ type: 'replying', id: 'replying' });
  if (options.hasEarlier) items.unshift({ type: 'loadEarlier', id: 'load-earlier' });
  return items.reverse();
}
