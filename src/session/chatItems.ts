import { activeChatProcessId, buildChatRenderItems } from '@todex/protocol/chatRenderItems';
import { awaitedBackgroundTasks, usageTotalTokens, type ConversationRuntime } from '@todex/protocol/conversationRuntime';
import type { MarkdownBlock } from '@todex/protocol/markdown';
import {
  isCollapsibleProgressEntry,
  isStepProgressEntry,
  isVisibleConversationEntry,
  latestIncomingEntryIds,
  type TimelineEntry,
  type UsageRecord,
} from '@todex/protocol/mobileParity';
import type { ChatItem, ReplyPart, TurnUsage } from '../components/chat/timeline-item';
import type { MessageKey, MessageParams } from '../i18n';
import { blockChars, endsInOpenFence, keepMarkdownBlocks, KEEP_BLOCKS_FROM, markdownBlocks, replyParts, sameBlocks, SPLIT_REPLY_FROM } from './markdownBlocks';
import { isToolEntry, launchesBackgroundTask } from './toolSteps';

export type Translator = (key: MessageKey, params?: MessageParams) => string;

const PROVIDER_TURN_NOTICES = {
  background_task: 'chat.providerTurn.backgroundTask',
  wakeup: 'chat.providerTurn.wakeup',
  cron: 'chat.providerTurn.cron',
  goal: 'chat.providerTurn.goal',
  unknown: 'chat.providerTurn.backgroundTask',
} as const satisfies Record<NonNullable<TimelineEntry['providerTrigger']>, MessageKey>;

const PROVIDER_NOTICES = {
  auto_mode_unavailable: 'chat.providerNotice.autoModeUnavailable',
  background_tasks_ended: 'chat.providerNotice.backgroundTasksEnded',
  bypass_mode_disabled: 'chat.providerNotice.bypassModeDisabledNoLayer',
  context_lost: 'chat.providerNotice.contextLost',
  plan_handoff: 'chat.providerNotice.planHandoff',
  plan_reentered: 'chat.providerNotice.planReentered',
  provider_warning: 'chat.providerNotice.warning',
  auto_review: 'chat.providerNotice.autoReviewApproved',
} as const satisfies Record<NonNullable<TimelineEntry['providerNotice']>, MessageKey>;

/** An agent warning's lead-in, by `metadata.kind`. */
const PROVIDER_WARNINGS = {
  config: 'chat.providerNotice.configWarning',
  deprecation: 'chat.providerNotice.deprecationNotice',
  guardian: 'chat.providerNotice.guardianWarning',
  warning: 'chat.providerNotice.warning',
} as const satisfies Record<NonNullable<TimelineEntry['providerNoticeWarningKind']>, MessageKey>;

/** An auto-review notice, by its outcome. */
const AUTO_REVIEWS = {
  approved: 'chat.providerNotice.autoReviewApproved',
  denied: 'chat.providerNotice.autoReviewDenied',
  timedOut: 'chat.providerNotice.autoReviewTimedOut',
  aborted: 'chat.providerNotice.autoReviewAborted',
  strictReviewRequired: 'chat.providerNotice.autoReviewNeedsPerson',
} as const satisfies Record<NonNullable<TimelineEntry['providerNoticeReviewStatus']>, MessageKey>;

const BACKGROUND_ENDED_REASONS: Record<string, MessageKey> = {
  settings_changed: 'chat.backgroundEnded.settingsChanged',
  daemon_restarted: 'chat.backgroundEnded.daemonRestarted',
  stopped: 'chat.backgroundEnded.stopped',
  evicted: 'chat.backgroundEnded.evicted',
  expired: 'chat.backgroundEnded.expired',
  user_stopped: 'chat.backgroundEnded.userStopped',
};

const SETTINGS_SOURCES: Record<string, MessageKey> = {
  userSettings: 'chat.settingsSource.userSettings',
  projectSettings: 'chat.settingsSource.projectSettings',
  localSettings: 'chat.settingsSource.localSettings',
  policySettings: 'chat.settingsSource.policySettings',
  flagSettings: 'chat.settingsSource.flagSettings',
};

/** Localized line for a turn the agent started on its own (`TimelineEntry.providerTrigger`). */
export function providerTriggerText(entry: TimelineEntry, translate: Translator, agentName = 'Claude Code'): string | null {
  // TodeX's notice that a background agent call ended woke the agent: the
  // notice itself is for the agent, so one quiet line stands in for it.
  if (entry.agentCallNotice) return translate('chat.agentCallNoticeUnknown');
  if (!entry.providerTrigger) return null;
  return translate(PROVIDER_TURN_NOTICES[entry.providerTrigger], { agent: agentName });
}

/** Localized provider notice line (`TimelineEntry.providerNotice`, including `plan_handoff`). */
export function providerNoticeText(
  entry: TimelineEntry,
  translate: Translator,
  opts: { agentName?: string; resolveModelName?: (modelId: string) => string } = {},
): string | null {
  const notice = entry.providerNotice;
  if (!notice) return null;
  const agent = opts.agentName || 'Claude Code';
  const source = entry.providerNoticeSettingsSource;
  const layer = source ? (SETTINGS_SOURCES[source] ? translate(SETTINGS_SOURCES[source]) : source) : '';
  switch (notice) {
    case 'background_tasks_ended':
      return translate(PROVIDER_NOTICES[notice], {
        agent,
        reason: translate(BACKGROUND_ENDED_REASONS[entry.subtitle] ?? 'chat.backgroundEnded.processEnded', { agent }),
      });
    case 'auto_mode_unavailable':
      if (entry.providerNoticeCause !== 'settings') return translate(PROVIDER_NOTICES[notice]);
      return layer
        ? translate('chat.providerNotice.autoModeDisabledBySettings', { agent, layer, ask: translate('chat.permissionAsk') })
        : translate('chat.providerNotice.autoModeDisabledBySettingsNoLayer', { agent, ask: translate('chat.permissionAsk') });
    case 'bypass_mode_disabled':
      return layer ? translate('chat.providerNotice.bypassModeDisabled', { agent, layer }) : translate(PROVIDER_NOTICES[notice], { agent });
    case 'context_lost':
      return translate(PROVIDER_NOTICES[notice], { agent });
    case 'plan_handoff': {
      if (!entry.providerNoticeModel) return translate('chat.providerNotice.planHandoffNoModel');
      const model = opts.resolveModelName?.(entry.providerNoticeModel) || entry.providerNoticeModel;
      return entry.providerNoticeApplied === 'next_turn'
        ? translate('chat.providerNotice.planHandoffNextTurn', { model })
        : translate(PROVIDER_NOTICES[notice], { model });
    }
    case 'plan_reentered': {
      if (!entry.providerNoticeModel) return translate('chat.providerNotice.planReenteredNoModel');
      const model = opts.resolveModelName?.(entry.providerNoticeModel) || entry.providerNoticeModel;
      return translate(PROVIDER_NOTICES[notice], { model });
    }
    case 'provider_warning':
    case 'auto_review': {
      // The agent's own text (the warning, or what was reviewed) follows.
      const lead = notice === 'provider_warning'
        ? translate(PROVIDER_WARNINGS[entry.providerNoticeWarningKind ?? 'warning'], { agent })
        : translate(AUTO_REVIEWS[entry.providerNoticeReviewStatus ?? 'approved'], { agent });
      return entry.subtitle ? translate('chat.providerNotice.withSubject', { notice: lead, subject: entry.subtitle }) : lead;
    }
  }
}

/**
 * Rows the chat shows (the desktop's `isChatTimelineEntry`): messages, steps,
 * errors, notices and plan reviews, but not the raw protocol rows
 * (`permission.resolved`, `mcp.*`, …) the timeline keeps for its own bookkeeping.
 */
export function isChatTimelineEntry(entry: TimelineEntry): boolean {
  return entry.kind !== 'system' || isStepProgressEntry(entry) || entry.category === 'error' || entry.category === 'extension'
    || entry.detailLocked === true || entry.providerTrigger !== undefined || entry.agentCallNotice !== undefined || entry.providerNotice !== undefined
    || entry.checkpointRestore !== undefined || entry.plan !== undefined || entry.title === 'turn.failed';
}

/** A failed turn's row (`turn.failed`, or the agent's error). */
export function isErrorEntry(entry: TimelineEntry): boolean {
  return entry.category === 'error' || entry.title === 'turn.failed';
}

/**
 * The rows of a chat, newest first (for an inverted list): visible messages,
 * the agent's narration and folded step groups in the protocol's chat layout
 * (the desktop's `buildChatRenderItems`), a "replying" row while a turn runs
 * without visible output yet, and "load earlier" at the top.
 */
/** A reply's parsed blocks; `keep` once its text is final (see `markdownBlocks`). */
export type ReplyBlocks = (entry: TimelineEntry, keep: boolean) => MarkdownBlock[];

const replyText = (entry: TimelineEntry) => entry.subtitle || entry.title;

/**
 * Token usage per turn, summed as the desktop's `TurnUsageSummary` does
 * (input, output, cache read and write, the total by `usageTotalTokens`, and
 * the models in the order first seen); records without a turn are left out.
 */
export function turnUsageByTurn(records: readonly UsageRecord[]): Map<string, TurnUsage> {
  const byTurn = new Map<string, TurnUsage>();
  // The runtime keeps its records newest first: read them oldest first, so models keep their first-seen order.
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index];
    if (!record?.turnId) continue;
    const sum = byTurn.get(record.turnId) ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, models: [] };
    byTurn.set(record.turnId, {
      input: sum.input + record.inputTokens,
      output: sum.output + record.outputTokens,
      cacheRead: sum.cacheRead + record.cachedInputTokens,
      cacheWrite: sum.cacheWrite + record.cacheWriteTokens,
      total: sum.total + usageTotalTokens(record),
      models: record.model && !sum.models.includes(record.model) ? [...sum.models, record.model] : sum.models,
    });
  }
  return byTurn;
}

function sameUsage(previous: TurnUsage | undefined, next: TurnUsage | undefined): boolean {
  if (!previous || !next) return previous === next;
  return previous.input === next.input && previous.output === next.output && previous.cacheRead === next.cacheRead
    && previous.cacheWrite === next.cacheWrite && previous.total === next.total && sameList(previous.models, next.models);
}

export function buildChatItems(runtime: ConversationRuntime, options: { hasEarlier: boolean; blocks?: ReplyBlocks }): ChatItem[] {
  // The runtime keeps its timeline newest first; grouping reads it in order.
  const chronological = [...runtime.timeline].reverse()
    .filter((entry) => (isVisibleConversationEntry(entry) || isCollapsibleProgressEntry(entry)) && isChatTimelineEntry(entry));
  const lastOfTurn = latestIncomingEntryIds(chronological);
  const running = runtime.status === 'running' || runtime.status === 'waitingPermission';
  // Group ids are unique per build; the guard keeps the list's keys unique
  // should two rows ever share one.
  const seen = new Map<string, number>();
  const unique = (id: string) => {
    const count = (seen.get(id) ?? 0) + 1;
    seen.set(id, count);
    return count === 1 ? id : `${id}#${count}`;
  };
  const rendered = buildChatRenderItems(chronological);
  const pending = new Set(runtime.pendingPermissions.map((permission) => permission.id));
  // Only the running turn's newest step group is still working, until the
  // agent replies after it (the desktop's `activeChatProcessId`).
  // Background tasks the agent still waits on (Claude Code's watchers, background
  // shells): no group is live meanwhile, the calls that launched them read as
  // running, and the trailing row waits on them (the desktop's `BackgroundTasksStatus`).
  const tasks = awaitedBackgroundTasks(runtime.backgroundTasks);
  const toolUseIds = tasks.flatMap((task) => (task.toolUseId ? [task.toolUseId] : []));
  const activeId = running && !tasks.length ? activeChatProcessId(rendered, runtime.activeTurnId || undefined) : '';
  const launchers: Record<string, TimelineEntry> = {};
  // The newest error, once nothing was asked after it, offers to send the latest message again.
  let retryId = '';
  if (!running) {
    for (let index = rendered.length - 1; index >= 0; index -= 1) {
      const item = rendered[index];
      if (item.type !== 'entry') continue;
      if (item.entry.kind === 'outgoing') break;
      if (isErrorEntry(item.entry)) {
        retryId = item.entry.id;
        break;
      }
    }
  }
  // The conversation's newest reply: forking there keeps the whole history.
  let newestReplyId = '';
  for (let index = rendered.length - 1; index >= 0 && !newestReplyId; index -= 1) {
    const item = rendered[index];
    if (item.type === 'entry' && item.entry.kind === 'incoming' && lastOfTurn.has(item.entry.id)) newestReplyId = item.entry.id;
  }
  const blocksOf = options.blocks ?? ((entry: TimelineEntry, keep: boolean) => markdownBlocks(replyText(entry), keep));
  // The running turn's replies may still grow.
  const live = (entry: TimelineEntry) => running && Boolean(runtime.activeTurnId) && entry.turnId === runtime.activeTurnId;
  // A turn's last reply carries its usage (the desktop's reply stats).
  const usage = turnUsageByTurn(runtime.usageRecords);
  const usageOf = (entry: TimelineEntry): { usage?: TurnUsage } => {
    const turn = entry.kind === 'incoming' && entry.turnId && lastOfTurn.has(entry.id) ? usage.get(entry.turnId) : undefined;
    return turn ? { usage: turn } : {};
  };
  const items: ChatItem[] = rendered.flatMap((item): ChatItem[] => (item.type === 'entry'
    ? replyRows({
      type: 'entry', id: unique(item.entry.id), entry: item.entry, lastOfTurn: lastOfTurn.has(item.entry.id), retry: item.entry.id === retryId,
      newestReply: item.entry.id === newestReplyId,
      ...usageOf(item.entry),
    }, blocksOf, live(item.entry), unique)
    : [{
      type: 'executionGroup',
      id: unique(item.id),
      entries: item.entries,
      active: activeId !== '' && item.id === activeId,
      background: backgroundLaunches(item.entries, toolUseIds, launchers),
      // The desktop's `progressGroupLabel`: a group holding an unanswered approval says so.
      awaitingApproval: item.entries.some((entry) => entry.requestId !== undefined && pending.has(entry.requestId)),
    }]));
  const last = items[items.length - 1];
  const streaming = last?.type === 'entry' && last.entry.kind === 'incoming' && last.entry.turnId === runtime.activeTurnId;
  if (tasks.length) items.push({ type: 'backgroundTasks', id: 'background-tasks', tasks, launchers, running });
  else if (running && !streaming && !(last?.type === 'executionGroup' && last.active)) items.push({ type: 'replying', id: 'replying' });
  if (options.hasEarlier) items.unshift({ type: 'loadEarlier', id: 'load-earlier' });
  return items.reverse();
}

type EntryItem = Extract<ChatItem, { type: 'entry' }>;

/**
 * A long reply's row with its blocks parsed here (`ReplyPart`), or, past
 * `SPLIT_REPLY_FROM`, a row per run of blocks: the list then mounts the runs
 * on screen and leaves the rest to its window. The first row keeps the
 * entry's id; only the last has the footer (copy and fork) and the open fence.
 */
function replyRows(item: EntryItem, blocksOf: ReplyBlocks, live: boolean, unique: (id: string) => string): EntryItem[] {
  const { entry } = item;
  const text = replyText(entry);
  if (entry.kind !== 'incoming' || entry.detailLocked || text.length < KEEP_BLOCKS_FROM) return [item];
  const blocks = blocksOf(entry, !live);
  const open = endsInOpenFence(text, blocks);
  if (text.length < SPLIT_REPLY_FROM) return [{ ...item, part: { blocks, open, continued: false } }];
  const parts = replyParts(blocks);
  return parts.map((run, index) => {
    const last = index === parts.length - 1;
    const { usage, ...rest } = item;
    return {
      ...rest,
      ...(last && usage ? { usage } : {}),
      id: index ? unique(`${entry.id}:part${index}`) : item.id,
      lastOfTurn: last && item.lastOfTurn,
      retry: last && item.retry,
      newestReply: last && item.newestReply,
      part: { blocks: run, open: last && open, continued: index > 0 },
    };
  });
}

const NO_LAUNCHES: readonly string[] = [];

/** Ids of a group's tool rows that launched an awaited background task; each launcher is noted by its task's tool id. */
function backgroundLaunches(entries: readonly TimelineEntry[], toolUseIds: readonly string[], launchers: Record<string, TimelineEntry>): readonly string[] {
  if (!toolUseIds.length) return NO_LAUNCHES;
  const ids: string[] = [];
  for (const entry of entries) {
    if (!isToolEntry(entry) || !launchesBackgroundTask(entry, toolUseIds)) continue;
    ids.push(entry.id);
    const toolUseId = toolUseIds.find((id) => launchesBackgroundTask(entry, [id]));
    if (toolUseId && !entry.detailStub) launchers[toolUseId] = entry;
  }
  return ids.length ? ids : NO_LAUNCHES;
}

function samePart(previous: ReplyPart | undefined, next: ReplyPart | undefined): boolean {
  if (!previous || !next) return previous === next;
  return previous.open === next.open && previous.continued === next.continued && sameBlocks(previous.blocks, next.blocks);
}

const sameList = <T,>(left: readonly T[], right: readonly T[]) => left.length === right.length && left.every((value, index) => value === right[index]);

function sameItem(previous: ChatItem, next: ChatItem): boolean {
  switch (previous.type) {
    case 'backgroundTasks':
      return next.type === 'backgroundTasks' && previous.running === next.running && sameList(previous.tasks, next.tasks)
        && sameList(Object.values(previous.launchers), Object.values(next.launchers));
    case 'entry':
      if (next.type !== 'entry' || previous.lastOfTurn !== next.lastOfTurn || previous.retry !== next.retry || previous.newestReply !== next.newestReply) return false;
      if (!sameUsage(previous.usage, next.usage)) return false;
      if (previous.entry === next.entry) return samePart(previous.part, next.part);
      // Without its footer a reply's row shows only its blocks: a split reply
      // growing below a run (a new entry object for every delta) leaves it as it is.
      return !next.lastOfTurn && previous.entry.id === next.entry.id && previous.part !== undefined && samePart(previous.part, next.part);
    case 'executionGroup':
      return next.type === 'executionGroup' && previous.active === next.active && previous.awaitingApproval === next.awaitingApproval
        && sameList(previous.background, next.background)
        && previous.entries.length === next.entries.length && previous.entries.every((entry, index) => entry === next.entries[index]);
    default:
      return previous.type === next.type;
  }
}

/**
 * `buildChatItems` that hands back the previous build's object for every row
 * that did not change (the runtime keeps unchanged entries), so the memoized
 * rows of the chat list render only what an update touched: while a reply
 * streams, its own row.
 */
export function createChatItemsBuilder(): (runtime: ConversationRuntime, options: { hasEarlier: boolean }) => ChatItem[] {
  let previous = new Map<string, ChatItem>();
  // Blocks by entry object (the runtime keeps unchanged entries): a rebuild
  // does not look a long text up again, and a reply that stops growing is
  // kept without parsing it again.
  const parsed = new WeakMap<TimelineEntry, { blocks: MarkdownBlock[]; kept: boolean }>();
  const blocks: ReplyBlocks = (entry, keep) => {
    const hit = parsed.get(entry);
    if (hit) {
      if (keep && !hit.kept) {
        keepMarkdownBlocks(replyText(entry), hit.blocks);
        parsed.set(entry, { blocks: hit.blocks, kept: true });
      }
      return hit.blocks;
    }
    const fresh = markdownBlocks(replyText(entry), keep);
    parsed.set(entry, { blocks: fresh, kept: keep });
    return fresh;
  };
  return (runtime, options) => {
    const items = buildChatItems(runtime, { ...options, blocks }).map((item) => {
      const kept = previous.get(item.id);
      return kept && sameItem(kept, item) ? kept : item;
    });
    previous = new Map(items.map((item) => [item.id, item]));
    return items;
  };
}

/** About a screenful and a half of reply text: what the chat's first frame mounts at most. */
const FIRST_FRAME_CHARS = 3_000;
const FIRST_FRAME_MIN_ROWS = 2;
const FIRST_FRAME_MAX_ROWS = 10;

/**
 * How many of the newest rows (`items` is newest first) the chat mounts in
 * the frame that shows it: rows until their text fills about a screen, 2 to
 * 10. Short turns keep ten rows; a few long replies are not all laid out
 * before anything shows, and the list mounts the rest as it scrolls.
 */
export function firstFrameRows(items: readonly ChatItem[]): number {
  let chars = 0;
  let rows = 0;
  for (const item of items) {
    rows += 1;
    chars += item.type === 'entry' ? (item.part ? item.part.blocks.reduce((sum, block) => sum + blockChars(block), 0) : replyText(item.entry).length) : 200;
    if (rows >= FIRST_FRAME_MAX_ROWS || (rows >= FIRST_FRAME_MIN_ROWS && chars >= FIRST_FRAME_CHARS)) break;
  }
  return Math.max(rows, FIRST_FRAME_MIN_ROWS);
}
