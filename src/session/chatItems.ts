import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import {
  buildConversationRenderItems,
  isCollapsibleProgressEntry,
  isStepProgressEntry,
  isVisibleConversationEntry,
  latestIncomingEntryIds,
  type TimelineEntry,
} from '@todex/protocol/mobileParity';
import type { ChatItem } from '../components/chat/timeline-item';

/**
 * Rows the chat shows (the desktop's `isChatTimelineEntry`): messages, steps,
 * errors and notices, but not the raw protocol rows (`permission.resolved`,
 * `mcp.*`, …) the timeline keeps for its own bookkeeping.
 */
export function isChatTimelineEntry(entry: TimelineEntry): boolean {
  return entry.kind !== 'system' || isStepProgressEntry(entry) || entry.category === 'error' || entry.category === 'extension'
    || entry.detailLocked === true || entry.providerTrigger !== undefined || entry.providerNotice !== undefined || entry.title === 'turn.failed';
}

/**
 * The rows of a chat, newest first (for an inverted list): visible messages
 * and folded step groups as the protocol builds them, a "replying" row while
 * a turn runs without visible output yet, and "load earlier" at the top.
 */
export function buildChatItems(runtime: ConversationRuntime, options: { hasEarlier: boolean }): ChatItem[] {
  // The runtime keeps its timeline newest first; grouping reads it in order.
  const chronological = [...runtime.timeline].reverse()
    .filter((entry) => (isVisibleConversationEntry(entry) || isCollapsibleProgressEntry(entry)) && isChatTimelineEntry(entry));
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
  const rendered = buildConversationRenderItems(chronological);
  const pending = new Set(runtime.pendingPermissions.map((permission) => permission.id));
  // Only the running turn's newest step group is still working, until the
  // agent replies after it (the desktop's `activeChatProcessId`).
  let activeGroup = -1;
  if (running && runtime.activeTurnId) {
    for (let index = rendered.length - 1; index >= 0; index -= 1) {
      const item = rendered[index];
      if (item.type === 'executionGroup' && item.entries.some((entry) => entry.turnId === runtime.activeTurnId)) {
        activeGroup = index;
        break;
      }
    }
    if (rendered.slice(activeGroup + 1).some((item) => item.type === 'entry' && item.entry.kind === 'incoming')) activeGroup = -1;
  }
  const items: ChatItem[] = rendered.map((item, index): ChatItem => (item.type === 'entry'
    ? { type: 'entry', id: unique(item.entry.id), entry: item.entry, lastOfTurn: lastOfTurn.has(item.entry.id) }
    : {
      type: 'executionGroup',
      id: unique(item.id),
      entries: item.entries,
      active: index === activeGroup,
      // The desktop's `progressGroupLabel`: a group holding an unanswered approval says so.
      awaitingApproval: item.entries.some((entry) => entry.requestId !== undefined && pending.has(entry.requestId)),
    }));
  const last = items[items.length - 1];
  const streaming = last?.type === 'entry' && last.entry.kind === 'incoming' && last.entry.turnId === runtime.activeTurnId;
  if (running && !streaming && !(last?.type === 'executionGroup' && last.active)) items.push({ type: 'replying', id: 'replying' });
  if (options.hasEarlier) items.unshift({ type: 'loadEarlier', id: 'load-earlier' });
  return items.reverse();
}
