import { activeChatProcessId, buildChatRenderItems } from '@todex/protocol/chatRenderItems';
import { awaitedBackgroundTasks, type ConversationRuntime } from '@todex/protocol/conversationRuntime';
import {
  isCollapsibleProgressEntry,
  isStepProgressEntry,
  isVisibleConversationEntry,
  latestIncomingEntryIds,
  type TimelineEntry,
} from '@todex/protocol/mobileParity';
import type { ChatItem } from '../components/chat/timeline-item';
import type { MessageKey, MessageParams } from '../i18n';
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
    || entry.detailLocked === true || entry.providerTrigger !== undefined || entry.providerNotice !== undefined
    || entry.plan !== undefined || entry.title === 'turn.failed';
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
export function buildChatItems(runtime: ConversationRuntime, options: { hasEarlier: boolean }): ChatItem[] {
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
  const items: ChatItem[] = rendered.map((item): ChatItem => (item.type === 'entry'
    ? {
      type: 'entry', id: unique(item.entry.id), entry: item.entry, lastOfTurn: lastOfTurn.has(item.entry.id), retry: item.entry.id === retryId,
      newestReply: item.entry.id === newestReplyId,
    }
    : {
      type: 'executionGroup',
      id: unique(item.id),
      entries: item.entries,
      active: activeId !== '' && item.id === activeId,
      background: backgroundLaunches(item.entries, toolUseIds, launchers),
      // The desktop's `progressGroupLabel`: a group holding an unanswered approval says so.
      awaitingApproval: item.entries.some((entry) => entry.requestId !== undefined && pending.has(entry.requestId)),
    }));
  const last = items[items.length - 1];
  const streaming = last?.type === 'entry' && last.entry.kind === 'incoming' && last.entry.turnId === runtime.activeTurnId;
  if (tasks.length) items.push({ type: 'backgroundTasks', id: 'background-tasks', tasks, launchers, running });
  else if (running && !streaming && !(last?.type === 'executionGroup' && last.active)) items.push({ type: 'replying', id: 'replying' });
  if (options.hasEarlier) items.unshift({ type: 'loadEarlier', id: 'load-earlier' });
  return items.reverse();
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

const sameList = <T,>(left: readonly T[], right: readonly T[]) => left.length === right.length && left.every((value, index) => value === right[index]);

function sameItem(previous: ChatItem, next: ChatItem): boolean {
  switch (previous.type) {
    case 'backgroundTasks':
      return next.type === 'backgroundTasks' && previous.running === next.running && sameList(previous.tasks, next.tasks)
        && sameList(Object.values(previous.launchers), Object.values(next.launchers));
    case 'entry':
      return next.type === 'entry' && previous.entry === next.entry && previous.lastOfTurn === next.lastOfTurn && previous.retry === next.retry
        && previous.newestReply === next.newestReply;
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
  return (runtime, options) => {
    const items = buildChatItems(runtime, options).map((item) => {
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
    chars += item.type === 'entry' ? (item.entry.subtitle || item.entry.title).length : 200;
    if (rows >= FIRST_FRAME_MAX_ROWS || (rows >= FIRST_FRAME_MIN_ROWS && chars >= FIRST_FRAME_CHARS)) break;
  }
  return Math.max(rows, FIRST_FRAME_MIN_ROWS);
}
