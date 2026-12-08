import { followUpQueueFrame } from '@todex/protocol/conversationCommands';
import { backendWallClockToIso, createRequestId, type KanbanTimeZone } from '@todex/protocol/todex';
import { parseConversationSchedule, type ConversationManifest, type ConversationSchedule, type ProviderDescriptor, type ProviderKind, type V2ApiClient } from '@todex/protocol/v2';
import { weekdayNames } from '../components/kanban/calendar-format';
import { t, type Locale } from '../i18n';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { promptFields } from './chat';
import { ProtocolCommandError } from './commands';
import { listedConversation, NONE_WORKSPACE_ID, type ConversationItem, type WorkspaceItem } from './conversations';
import { compareKanbanTasks, kanbanTaskCanStartConversation, kanbanTaskConversationIds, kanbanTaskDraftText, type KanbanTask } from './kanbanTasks';
import type { LinkStatus } from './link';
import { newConversationAgent, permissionModes, resolveChoice, resolveRunModes, type ModelCatalog } from './models';
import { scheduleTimeProblem, setConversationSchedule, supportsScheduledConversations } from './schedules';
import { createStore, useStore, type Store } from './store';

/**
 * The Schedule page (`ArrangePanel` on the desktop): Plan tasks placed on a
 * calendar of the next seven days, where each placed task becomes a scheduled
 * conversation (`conversation.schedule` + `conversation.queue.add`). Times on
 * the calendar are minutes since the backend's midnight of day 0.
 */

/** Days the calendar shows, from today. */
export const ARRANGE_DAYS = 7;
/** A start must be at least this far away to be offered. */
export const ARRANGE_LEAD_MS = 2 * 60_000;
/** Auto places tasks between this time of day and midnight. */
export const ARRANGE_AUTO_FROM = 7 * 60;
/** Minutes in one calendar day. */
export const DAY_MINUTES = 1440;
/** Starts snap to half hours, and no card is drawn shorter than this. */
export const SCHEDULE_STEP = 30;
/** Maximum cards rendered side by side in a day column before "+N more". */
export const SCHEDULE_LANES = 3;

const MINUTE = 60_000;
const DAY = DAY_MINUTES * MINUTE;
const COMMAND_TIMEOUT_MS = 30_000;
const DURATIONS_KEY = 'arrange.durations.v1';

export type ArrangeWeek = {
  zone: KanbanTimeZone;
  /** Backend wall-clock midnight of day 0, as a UTC-based millisecond value. */
  startWall: number;
  days: { name: string; date: number }[];
  /** Current backend wall-clock minutes since midnight of day 0. */
  now: number;
  /** The first half hour a task can still be placed at. */
  earliest: number;
};

/** This device's zone, until the backend has told its own. */
export function localTimeZone(now = Date.now()): KanbanTimeZone {
  return { offsetMinutes: -new Date(now).getTimezoneOffset() };
}

const wallOf = (instant: number, zone: KanbanTimeZone) => instant + zone.offsetMinutes * MINUTE;

/** The seven days from today in the backend's zone, with short weekday names without `Intl` (Hermes-safe). */
export function arrangeWeek(zone: KanbanTimeZone, locale: Locale, now = Date.now()): ArrangeWeek {
  const wallNow = wallOf(now, zone);
  const startWall = Math.floor(wallNow / DAY) * DAY;
  const names = weekdayNames(locale);
  const days = Array.from({ length: ARRANGE_DAYS }, (_, day) => {
    const date = new Date(startWall + day * DAY);
    const index = (date.getUTCDay() + 6) % 7;
    const raw = names[index] ?? '';
    return {
      name: locale === 'zh-CN' ? `周${raw}` : raw,
      date: date.getUTCDate(),
    };
  });
  return {
    zone,
    startWall,
    days,
    now: Math.floor((wallNow - startWall) / MINUTE),
    earliest: Math.ceil((wallNow + ARRANGE_LEAD_MS - startWall) / (SCHEDULE_STEP * MINUTE)) * SCHEDULE_STEP,
  };
}

/** Where an instant falls on the calendar, or null outside the week. */
export function arrangeMinutesOf(week: ArrangeWeek, iso: string): number | null {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  const minutes = Math.floor((wallOf(parsed, week.zone) - week.startWall) / MINUTE);
  return minutes >= 0 && minutes < ARRANGE_DAYS * DAY_MINUTES ? minutes : null;
}

/** The UTC ISO instant of a place on the calendar (`minutes` since day 0 midnight). */
export function arrangeInstant(week: ArrangeWeek, minutes: number): string {
  return new Date(week.startWall + (minutes - week.zone.offsetMinutes) * MINUTE).toISOString();
}

/** Snaps `minutes` to the nearest 30-minute step within the 7-day range. */
export function snapArrangeMinutes(minutes: number): number {
  return Math.min(ARRANGE_DAYS * DAY_MINUTES - SCHEDULE_STEP, Math.max(0, Math.round(minutes / SCHEDULE_STEP) * SCHEDULE_STEP));
}

const pad2 = (value: number) => String(value).padStart(2, '0');

/** Formats a board slot (`minutes` since day 0 midnight) as e.g. `Mon 14:30` / `周一 14:30`. */
export function formatArrangeSlot(week: ArrangeWeek, minutes: number): string {
  const dayIndex = Math.max(0, Math.min(ARRANGE_DAYS - 1, Math.floor(minutes / DAY_MINUTES)));
  const day = week.days[dayIndex];
  const timeOfDay = ((minutes % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  const clock = `${pad2(Math.floor(timeOfDay / 60))}:${pad2(timeOfDay % 60)}`;
  return day ? `${day.name} ${day.date} ${clock}` : clock;
}

/**
 * Auto: each task at the first half hour from `earliest` on where nothing
 * else runs, in order and within the day's hours (`07:00` to `24:00`).
 */
export function arrangeAuto(
  waiting: readonly { id: string; duration: number }[],
  booked: readonly { at: number; duration: number }[],
  earliest: number,
): Map<string, number> {
  const taken = booked.map(({ at, duration }) => ({ at, duration }));
  const placed = new Map<string, number>();
  for (const { id, duration } of waiting) {
    for (let at = earliest; at < ARRANGE_DAYS * DAY_MINUTES; at += SCHEDULE_STEP) {
      const time = at % DAY_MINUTES;
      if (time < ARRANGE_AUTO_FROM || time + duration > DAY_MINUTES) continue;
      if (taken.some((other) => at < other.at + other.duration && other.at < at + duration)) continue;
      taken.push({ at, duration });
      placed.set(id, at);
      break;
    }
  }
  return placed;
}

export type ArrangeEntry = {
  /** `task:<kanban id>`, `conv:<conversation id>` or `legacy:<kanban id>`. */
  id: string;
  kind: 'task' | 'conversation' | 'legacy';
  title: string;
  workspaceId: string;
  /** The Plan task behind it, if any. */
  task?: KanbanTask;
  conversation?: ConversationItem;
  /** Provider id of the conversation that runs it. */
  provider?: string;
  /** ISO instant it is sent at; absent while waiting. */
  at?: string;
  /** The backend restarted and lost what it held. */
  interrupted?: boolean;
};

export type ArrangeEntriesInput = {
  tasks: readonly KanbanTask[];
  conversations: readonly ConversationItem[];
  /** Real workspaces on the selected backend (`NONE_WORKSPACE_ID` excluded for tasks). */
  workspaceIds: ReadonlySet<string>;
  zone: KanbanTimeZone;
  conversationTitle: (conversation: ConversationItem) => string;
};

/**
 * Waiting: planned tasks in real workspaces that can start a conversation and
 * have no schedule. Scheduled: every active/interrupted scheduled conversation
 * (preferring the linked Plan task's title), and legacy kanban schedules still pending.
 */
export function arrangeEntries({ tasks, conversations, workspaceIds, zone, conversationTitle }: ArrangeEntriesInput): {
  waiting: ArrangeEntry[];
  scheduled: ArrangeEntry[];
} {
  const live = tasks.filter((task) => !task.deletedAt);
  const inWorkspace = (workspaceId: string) => workspaceId !== NONE_WORKSPACE_ID && workspaceIds.has(workspaceId);
  const taskOfConversation = new Map<string, KanbanTask>();
  for (const task of live) {
    for (const id of kanbanTaskConversationIds(task)) taskOfConversation.set(id, task);
  }

  const waiting: ArrangeEntry[] = live
    .filter((task) => task.status === 'planned'
      && inWorkspace(task.workspaceId)
      && task.schedule?.status !== 'pending'
      && kanbanTaskCanStartConversation(task, live))
    .sort(compareKanbanTasks)
    .map((task) => ({ id: `task:${task.id}`, kind: 'task', title: task.title, workspaceId: task.workspaceId, task }));

  const scheduled: ArrangeEntry[] = [];
  for (const conversation of conversations) {
    if (!listedConversation(conversation) || conversation.ephemeral) continue;
    const schedule = parseConversationSchedule(conversation.manifest.schedule);
    if (!schedule) continue;
    const task = taskOfConversation.get(conversation.id);
    scheduled.push({
      id: `conv:${conversation.id}`,
      kind: 'conversation',
      title: task?.title || conversationTitle(conversation),
      workspaceId: conversation.workspaceId,
      task,
      conversation,
      provider: conversation.provider,
      at: schedule.at,
      ...(schedule.interrupted ? { interrupted: true } : {}),
    });
  }
  for (const task of live) {
    if (task.schedule?.status !== 'pending' || !inWorkspace(task.workspaceId)) continue;
    const at = backendWallClockToIso(task.schedule.at, zone);
    if (!at) continue;
    scheduled.push({
      id: `legacy:${task.id}`,
      kind: 'legacy',
      title: task.title,
      workspaceId: task.workspaceId,
      task,
      provider: task.schedule.provider,
      at,
    });
  }
  scheduled.sort((a, b) => Date.parse(a.at ?? '') - Date.parse(b.at ?? '') || a.id.localeCompare(b.id));
  return { waiting, scheduled };
}

export type PlacedDayItem<T> = {
  item: T;
  /** Minutes since the day's midnight. */
  start: number;
  end: number;
  lane: number;
  columns: number;
};

export type DayOverflow = {
  start: number;
  count: number;
};

/**
 * Assigns non-overlapping columns (`0 .. SCHEDULE_LANES - 1`) to items in a single
 * day (`at` already relative to the day's midnight). Clusters exceeding
 * `SCHEDULE_LANES` emit compact overflow counters while preserving up to two visible lanes.
 */
export function layoutArrangeDay<T extends { id: string; at: number; duration: number }>(items: readonly T[]): {
  placed: PlacedDayItem<T>[];
  overflow: DayOverflow[];
} {
  const normalized = items
    .map((item) => {
      const start = Math.max(0, Math.min(item.at, DAY_MINUTES - SCHEDULE_STEP));
      const end = Math.min(DAY_MINUTES, start + Math.max(SCHEDULE_STEP, item.duration));
      return { item, start, end };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end || a.item.id.localeCompare(b.item.id));

  const placed: PlacedDayItem<T>[] = [];
  const overflow: DayOverflow[] = [];

  type ClusterEntry = { item: T; start: number; end: number; lane: number };
  let cluster: ClusterEntry[] = [];
  let laneEnds: number[] = [];

  const flushCluster = () => {
    if (!cluster.length) return;
    const totalLanes = laneEnds.length;
    const overflowed = totalLanes > SCHEDULE_LANES;
    const visibleLanes = overflowed ? SCHEDULE_LANES - 1 : totalLanes;
    const columns = overflowed ? SCHEDULE_LANES : totalLanes;
    const buckets = new Map<number, number>();
    for (const entry of cluster) {
      if (entry.lane < visibleLanes) {
        placed.push({ item: entry.item, start: entry.start, end: entry.end, lane: entry.lane, columns });
      } else {
        buckets.set(entry.start, (buckets.get(entry.start) ?? 0) + 1);
      }
    }
    for (const [start, count] of buckets) overflow.push({ start, count });
    cluster = [];
    laneEnds = [];
  };

  for (const entry of normalized) {
    const clusterEnd = laneEnds.length ? Math.max(...laneEnds) : -1;
    if (laneEnds.length && entry.start >= clusterEnd) flushCluster();
    let lane = laneEnds.findIndex((end) => end <= entry.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = entry.end;
    cluster.push({ ...entry, lane });
  }
  flushCluster();
  return { placed, overflow };
}

/** Minutes a task can be set to take. */
export const ARRANGE_DURATIONS: readonly number[] = [15, 30, 60, 120];
export const ARRANGE_DEFAULT_DURATION = 15;

/** The duration key of an entry: its Plan task when it has one, else its entry id. */
export function arrangeDurationKey(entry: Pick<ArrangeEntry, 'id' | 'task'>): string {
  return entry.task ? `task:${entry.task.id}` : entry.id;
}

/** Deterministic duration label across Hermes builds without `Intl.NumberFormat` `unit`. */
export function formatArrangeDuration(minutes: number, locale: Locale): string {
  if (minutes >= 60) {
    const hours = minutes / 60;
    if (locale === 'zh-CN') return `${hours} 小时`;
    if (locale === 'ja') return `${hours} 時間`;
    if (locale === 'ko') return `${hours}시간`;
    return `${hours} hr`;
  }
  if (locale === 'zh-CN') return `${minutes} 分钟`;
  if (locale === 'ja') return `${minutes} 分`;
  if (locale === 'ko') return `${minutes}분`;
  return `${minutes} min`;
}

/**
 * Per-device task durations for the Schedule board (`arrange.durations.v1`).
 * Used only to size cards and avoid Auto overlaps; early writes beat `hydrate()`.
 */
export class ArrangeDurations {
  readonly values: Store<Record<string, number>> = createStore<Record<string, number>>({});
  private readonly changed = new Set<string>();

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    const raw = await this.kv.getJson(DURATIONS_KEY).catch(() => null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const loaded = Object.fromEntries(
      Object.entries(raw).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && ARRANGE_DURATIONS.includes(entry[1])),
    );
    this.values.set((current) => {
      const next = { ...loaded };
      for (const key of this.changed) {
        if (key in current) next[key] = current[key];
        else delete next[key];
      }
      return next;
    });
  }

  set(key: string, minutes: number): void {
    if (!ARRANGE_DURATIONS.includes(minutes)) return;
    const current = this.values.get();
    if ((current[key] ?? ARRANGE_DEFAULT_DURATION) === minutes) return;
    this.changed.add(key);
    const next = { ...current };
    if (minutes === ARRANGE_DEFAULT_DURATION) delete next[key];
    else next[key] = minutes;
    this.values.set(next);
    void this.kv.setJson(DURATIONS_KEY, next).catch(() => undefined);
  }
}

export const arrangeDurations = new ArrangeDurations();

export function useArrangeDurations(): Record<string, number> {
  return useStore(arrangeDurations.values);
}

/** What `ArrangeScheduler` reads from `LinkManager`. */
export type ArrangeLink = {
  readonly status: { get: () => Pick<LinkStatus, 'phase' | 'providers'> };
  request: (type: string, payload: Record<string, unknown>, timeoutMs?: number) => Promise<Record<string, unknown>>;
  api: () => Pick<V2ApiClient, 'createConversation' | 'deleteConversation'> | null;
};

/** What `ArrangeScheduler` reads from an open `ChatSession`. */
export type ArrangeOpenSession = {
  readonly backendId: string;
  readonly state: { get: () => { readonly conversationId: string } };
  syncSchedule: (schedule: ConversationSchedule | null | undefined) => void;
};

export type ArrangeSchedulerDeps = {
  links: { link: (backendId: string) => ArrangeLink | undefined };
  conversations: {
    data: (backendId: string) => { workspaces: readonly WorkspaceItem[]; conversations: readonly ConversationItem[] };
    upsert: (backendId: string, manifest: ConversationManifest) => void;
    rememberTitle: (backendId: string, conversationId: string, title: string) => void;
    remove: (backendId: string, conversationId: string) => void;
    refresh: (backendId: string) => Promise<void>;
  };
  kanban: {
    tasks: (backendId: string) => readonly KanbanTask[];
    attachConversation: (backendId: string, taskId: string, conversationId: string) => void;
    detachConversation: (backendId: string, taskId: string, conversationId: string) => void;
  };
  models: Pick<ModelCatalog, 'models' | 'remembered' | 'rememberedRunModes'>;
  openSessions: { get: () => readonly ArrangeOpenSession[] };
  newItemId?: () => string;
  now?: () => number;
};

export type ArrangeActionResult<T = Record<never, never>> = ({ ok: true } & T) | { ok: false; error: string };

/** Pick the workspace's agent if it supports scheduled sends, else the first available schedulable agent. */
export function pickSchedulableAgent(providers: readonly ProviderDescriptor[], conversations: readonly ConversationItem[], workspaceId: string): ProviderKind | null {
  const preferred = newConversationAgent({ providers, conversations, activeConversationId: null, workspaceId });
  if (preferred && supportsScheduledConversations(providers, preferred)) return preferred;
  return providers.find((provider) => supportsScheduledConversations(providers, provider.id))?.id ?? null;
}

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/**
 * Schedules Plan tasks and updates/sends scheduled conversations directly over
 * the backend link without requiring a mounted `ChatSession` (ported from the
 * desktop's `scheduleTaskAt`, `scheduleConversation` and `sendScheduledNow`).
 */
export class ArrangeScheduler {
  private readonly newItemId: () => string;
  private readonly now: () => number;

  constructor(private readonly deps: ArrangeSchedulerDeps) {
    this.newItemId = deps.newItemId ?? (() => createRequestId('queued'));
    this.now = deps.now ?? (() => Date.now());
  }

  /**
   * Schedules a waiting Plan task at `atIso` by creating a fresh conversation,
   * attaching it to the task, arming `conversation.schedule`, and queueing the
   * task's draft text. Refuses and rolls back cleanly if creation or queueing fails.
   */
  async scheduleTaskAt(backendId: string, task: KanbanTask, atIso: string): Promise<ArrangeActionResult<{ conversationId: string }>> {
    if (!kanbanTaskCanStartConversation(task, this.deps.kanban.tasks(backendId))) {
      return { ok: false, error: t('sess.operationUnsupported') };
    }
    const at = new Date(atIso);
    const problem = scheduleTimeProblem(at, this.now());
    if (problem) return { ok: false, error: t(problem === 'past' ? 'kanban.schedulePast' : 'schedule.tooFar') };

    const link = this.deps.links.link(backendId);
    const api = link?.api();
    const status = link?.status.get();
    if (!link || !api || status?.phase !== 'open') return { ok: false, error: t('conversations.notConnected') };

    const { workspaces, conversations } = this.deps.conversations.data(backendId);
    const workspace = workspaces.find((item) => item.id === task.workspaceId && item.id !== NONE_WORKSPACE_ID);
    if (!workspace) return { ok: false, error: t('alert.noWorkspace') };

    const provider = pickSchedulableAgent(status.providers, conversations, task.workspaceId);
    if (!provider) return { ok: false, error: t('sess.scheduleNeedsUpgrade') };

    const descriptor = status.providers.find((item) => item.id === provider);
    const permissionConfig = descriptor?.capabilities.permissionConfig;
    const modes = permissionModes(permissionConfig);
    const runModes = resolveRunModes(permissionConfig, this.deps.models.rememberedRunModes(backendId, provider));
    if (modes.length > 0 && !runModes.permissionMode) {
      return { ok: false, error: t('sess.permissionSelectRequired') };
    }
    const modelChoice = resolveChoice(this.deps.models.models(backendId, provider), this.deps.models.remembered(backendId, provider));
    const draftText = kanbanTaskDraftText(task);
    const title = task.title.trim();

    let manifest: ConversationManifest;
    try {
      manifest = await api.createConversation({ provider, workspace: workspace.path, ...(title ? { title } : {}) });
    } catch (error) {
      return { ok: false, error: errorMessage(error, t('proto.sendFailed')) };
    }

    this.deps.conversations.upsert(backendId, manifest);
    if (title) this.deps.conversations.rememberTitle(backendId, manifest.id, title);
    this.deps.kanban.attachConversation(backendId, task.id, manifest.id);

    const request = (type: string, payload: Record<string, unknown>) => link.request(type, payload, COMMAND_TIMEOUT_MS);
    const rollbackNewConversation = async (disarm: boolean) => {
      if (disarm) await setConversationSchedule(request, manifest.id, null).catch(() => undefined);
      this.deps.kanban.detachConversation(backendId, task.id, manifest.id);
      await api.deleteConversation(manifest.id).catch(() => undefined);
      this.deps.conversations.remove(backendId, manifest.id);
    };

    try {
      await setConversationSchedule(request, manifest.id, at);
    } catch (error) {
      await rollbackNewConversation(false);
      return { ok: false, error: errorMessage(error, t('proto.sendFailed')) };
    }

    const fields = promptFields(draftText, {
      ...modelChoice,
      ...(runModes.permissionMode ? { permissionMode: runModes.permissionMode } : {}),
      workMode: runModes.workMode,
    });
    const frame = followUpQueueFrame('add', manifest.id, { ...fields, itemId: this.newItemId() });
    try {
      await link.request(frame.type, frame.payload, COMMAND_TIMEOUT_MS);
    } catch (error) {
      const unknownOutcome = error instanceof ProtocolCommandError && error.state === 'unknown';
      if (!unknownOutcome) await rollbackNewConversation(true);
      else void this.deps.conversations.refresh(backendId);
      return { ok: false, error: errorMessage(error, t('proto.sendFailed')) };
    }

    void this.deps.conversations.refresh(backendId);
    return { ok: true, conversationId: manifest.id };
  }

  /** Reschedules (`at`) or cancels (`null`) an existing conversation's schedule. */
  async scheduleConversation(backendId: string, conversationId: string, at: Date | null): Promise<ArrangeActionResult> {
    if (at) {
      const problem = scheduleTimeProblem(at, this.now());
      if (problem) return { ok: false, error: t(problem === 'past' ? 'kanban.schedulePast' : 'schedule.tooFar') };
    }
    const link = this.deps.links.link(backendId);
    if (!link || link.status.get().phase !== 'open') return { ok: false, error: t('conversations.notConnected') };
    try {
      const schedule = await setConversationSchedule((type, payload) => link.request(type, payload, COMMAND_TIMEOUT_MS), conversationId, at);
      this.syncOpenSessions(backendId, conversationId, schedule);
      void this.deps.conversations.refresh(backendId);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error, t('proto.sendFailed')) };
    }
  }

  /** Resumes and immediately sends held messages of a scheduled conversation. */
  async sendNow(backendId: string, conversationId: string): Promise<ArrangeActionResult> {
    const link = this.deps.links.link(backendId);
    if (!link || link.status.get().phase !== 'open') return { ok: false, error: t('conversations.notConnected') };
    try {
      const frame = followUpQueueFrame('resume', conversationId);
      await link.request(frame.type, frame.payload, COMMAND_TIMEOUT_MS);
      this.syncOpenSessions(backendId, conversationId, null);
      void this.deps.conversations.refresh(backendId);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error, t('proto.sendFailed')) };
    }
  }

  private syncOpenSessions(backendId: string, conversationId: string, schedule: ConversationSchedule | null): void {
    for (const session of this.deps.openSessions.get()) {
      if (session.backendId === backendId && session.state.get().conversationId === conversationId) {
        session.syncSchedule(schedule);
      }
    }
  }
}
