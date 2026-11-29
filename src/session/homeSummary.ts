import { usageTotalTokens } from '@todex/protocol/conversationRuntime';
import type { UsageRecord } from '@todex/protocol/mobileParity';
import { badgeAt, conversationKey, listedConversation, type ConversationItem } from './conversations';

export type WaitingReason = 'permission' | 'issue' | 'unread';
export type TodayRow = { item: ConversationItem; tokens: number; turns: number; at: number };

export type HomeSummary = {
  running: ConversationItem[];
  waiting: { item: ConversationItem; reason: WaitingReason }[];
  today: TodayRow[];
  todayTokens: number;
};

/** Local calendar day of a timestamp, as the desktop's `dayKey`. */
export function dayKey(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/**
 * What the home page shows, ported from the desktop's `HomePanel`: running
 * conversations, those waiting for the user (an approval, a failure or an
 * unread reply), and today's conversations with their turns and tokens.
 * Private and archived conversations stay out of the lists, as on the
 * desktop; today's tokens count every record of the day (the desktop's
 * `todayRecords`), private conversations aside. Statuses
 * come from the backends' manifests (the phone does not hold every
 * conversation's events); tokens only from usage recorded on this device.
 */
export function homeSummary(input: {
  conversations: readonly ConversationItem[];
  seen: Readonly<Record<string, number>>;
  usage: Readonly<Record<string, readonly UsageRecord[]>>;
  now: number;
}): HomeSummary {
  const today = dayKey(input.now);
  const listed = input.conversations.filter((item) => listedConversation(item) && !item.ephemeral);
  const byRecent = (a: ConversationItem, b: ConversationItem) => b.updatedAt - a.updatedAt;
  const running: ConversationItem[] = [];
  const waiting: HomeSummary['waiting'] = [];
  for (const item of listed) {
    if (item.status === 'waiting_permission') { waiting.push({ item, reason: 'permission' }); continue; }
    const badge = badgeAt(item, input.seen[conversationKey(item.backendId, item.id)]);
    if (badge === 'working') running.push(item);
    else if (badge === 'issue') waiting.push({ item, reason: 'issue' });
    else if (badge === 'unread') waiting.push({ item, reason: 'unread' });
  }
  running.sort(byRecent);
  waiting.sort((a, b) => byRecent(a.item, b.item));

  const privateKeys = new Set(input.conversations.filter((item) => item.ephemeral).map((item) => conversationKey(item.backendId, item.id)));
  const usage = new Map<string, { tokens: number; turns: Set<string>; at: number }>();
  let todayTokens = 0;
  for (const [backendId, records] of Object.entries(input.usage)) {
    for (const record of records) {
      if (dayKey(record.updatedAt) !== today) continue;
      const key = conversationKey(backendId, record.conversationId);
      const row = usage.get(key) ?? { tokens: 0, turns: new Set<string>(), at: 0 };
      const tokens = usageTotalTokens(record);
      row.tokens += tokens;
      row.turns.add(record.turnId ?? record.id);
      row.at = Math.max(row.at, record.updatedAt);
      usage.set(key, row);
      if (!privateKeys.has(key)) todayTokens += tokens;
    }
  }
  const todayRows = listed
    .filter((item) => usage.has(conversationKey(item.backendId, item.id)) || dayKey(item.updatedAt) === today)
    .map((item) => {
      const row = usage.get(conversationKey(item.backendId, item.id));
      return { item, tokens: row?.tokens ?? 0, turns: row?.turns.size ?? 0, at: Math.max(row?.at ?? 0, item.updatedAt) };
    })
    .sort((a, b) => b.at - a.at);
  return { running, waiting, today: todayRows, todayTokens };
}
