import { AppState } from 'react-native';
import { t } from '../i18n';
import { conversationKey, listedConversation, type BackendConversations, type ConversationItem, type ConversationStatus } from './conversations';
import type { AppStateSource } from './links';
import type { ReadableStore } from './notifications';

/**
 * How long after leaving the foreground the activity reads as paused: about
 * the background time iOS grants (`modules/background-link`), after which the
 * app is suspended and stops updating it. Each update while still running in
 * the background moves it on.
 */
export const LIVE_ACTIVITY_STALE_MS = 30_000;

/** What the activity says about its task: one is running, needs the user, or (once all are over) how the last one ended. */
export type LiveActivityPhase = 'running' | 'waiting' | 'done' | 'failed';

/**
 * Everything the Live Activity draws, already translated: its layout runs in
 * the widget extension, which has neither the app's strings nor its state.
 */
export type LiveActivityContent = {
  phase: LiveActivityPhase;
  /** The task shown: the conversation's title (a generic line for a private one). */
  title: string;
  /** Where it runs: its workspace and backend. */
  detail: string;
  /** The phase as words ("Running"). */
  status: string;
  running: number;
  waiting: number;
  /** Both counts as one line. */
  counts: string;
  /** Shown once the content went stale (the app was suspended and stopped updating it). */
  paused: string;
  /** Opened on a tap: the conversation, or home while several tasks are active. */
  url: string;
};

/** The system's Live Activity (`platform/liveActivity`; a fake in tests). One activity at a time. */
export type LiveActivityPresenter = {
  supported: () => boolean;
  /** Shows the content: starts the activity, or updates the one showing. `staleAt` marks when it can no longer be trusted. */
  show: (content: LiveActivityContent, staleAt?: number) => Promise<void>;
  /** Ends the activity, showing `content` until `dismissAt` (at once without it). */
  end: (content: LiveActivityContent | null, dismissAt?: number) => Promise<void>;
};

export type LiveActivityDeps = {
  presenter: LiveActivityPresenter;
  preferences: ReadableStore<{ liveActivity: boolean }>;
  conversations: { byBackend: ReadableStore<Record<string, BackendConversations>> };
  /** Asks for the title of the conversation shown (titles are decrypted when something shows them). */
  wantTitle: (backendId: string, conversationId: string) => void;
  backendName: (backendId: string) => string;
  /** Whether a backend's conversations show anywhere: a node of a group being left does not (`isListed`). */
  listed?: (backendId: string) => boolean;
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  report?: (error: unknown) => void;
};

/** Changes are applied together after this long, well under the second the activity should lag by. */
const APPLY_DELAY_MS = 250;
/** An ended activity stays on the Lock Screen this long. */
export const LIVE_ACTIVITY_LINGER_MS = 5 * 60_000;

const ACTIVE: ReadonlySet<ConversationStatus> = new Set(['running', 'waiting_permission']);

const STATUS_TEXT = {
  running: 'liveActivity.running',
  waiting: 'liveActivity.waiting',
  done: 'liveActivity.done',
  failed: 'liveActivity.failed',
} as const;

/** The app's deep link to a conversation (`app/c/[backendId]/[conversationId]`), or to home. */
export function liveActivityUrl(target: { backendId: string; conversationId: string } | null): string {
  return target ? `todex://c/${encodeURIComponent(target.backendId)}/${encodeURIComponent(target.conversationId)}` : 'todex://home';
}

type Pick = { item: ConversationItem; phase: LiveActivityPhase };

/**
 * The iOS Live Activity (Dynamic Island and Lock Screen) for the tasks of
 * every backend, new on the phone: while any listed conversation runs or
 * waits for the user it shows the counts and one of them (the newest waiting,
 * else the newest running); when the last one ends it shows how it ended for
 * `LIVE_ACTIVITY_LINGER_MS`. Statuses come from the backends' manifests, as
 * the home page's; a backend's cached list (`loadedAt` 0) is not trusted.
 *
 * The backend has no push service, so nothing updates the activity once the
 * app is suspended: going to the background marks it stale after
 * `LIVE_ACTIVITY_STALE_MS`, and its layout then says it is paused; coming back
 * shows the current state again.
 */
export class LiveActivityService {
  private appActive = true;
  private timer: unknown = null;
  /** Statuses seen per conversation, to tell how a task ended. */
  private readonly statuses = new Map<string, ConversationStatus>();
  /** The conversation that stopped being active last, and whether it failed. */
  private lastEnded: { key: string; failed: boolean } | null = null;
  private shown: LiveActivityContent | null = null;
  private shownStale = false;
  /** The conversation whose title was asked for last. */
  private titled = '';
  /** Serializes the presenter's calls, so a start is never overtaken by its update. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly deps: LiveActivityDeps) {}

  /** Whether this device shows Live Activities (iOS, with the native module in the build). */
  supported(): boolean {
    return this.deps.presenter.supported();
  }

  attach(appState: AppStateSource = AppState): () => void {
    if (!this.deps.presenter.supported()) return () => undefined;
    this.appActive = appState.currentState === 'active' || appState.currentState == null;
    // A previous run's activity may still show what it knew then.
    this.run(() => this.deps.presenter.end(null));
    const subscription = appState.addEventListener('change', (state) => {
      this.appActive = state === 'active';
      this.schedule(0);
    });
    const stopList = this.deps.conversations.byBackend.subscribe(() => this.schedule());
    const stopPreferences = this.deps.preferences.subscribe(() => this.schedule(0));
    this.schedule(0);
    return () => {
      subscription.remove();
      stopList();
      stopPreferences();
      if (this.timer !== null) this.deps.clearTimeout(this.timer);
      this.timer = null;
    };
  }

  private schedule(delay = APPLY_DELAY_MS): void {
    if (this.timer !== null) {
      if (delay > 0) return;
      this.deps.clearTimeout(this.timer);
    }
    this.timer = this.deps.setTimeout(() => {
      this.timer = null;
      this.apply();
    }, delay);
  }

  private apply(): void {
    const items = this.items();
    this.trackEnds(items);
    if (!this.deps.preferences.get().liveActivity) {
      if (this.shown) this.endShown(null);
      return;
    }
    const waiting = items.filter((item) => item.status === 'waiting_permission');
    const running = items.filter((item) => item.status === 'running');
    const newest = (list: ConversationItem[]) => list.reduce<ConversationItem | null>((best, item) => (!best || item.updatedAt > best.updatedAt ? item : best), null);
    const waitingItem = newest(waiting);
    const runningItem = newest(running);
    const current: Pick | null = waitingItem ? { item: waitingItem, phase: 'waiting' } : runningItem ? { item: runningItem, phase: 'running' } : null;

    if (!current) {
      if (!this.shown) return;
      const ended = this.endedItem();
      const phase: LiveActivityPhase = this.lastEnded?.failed ? 'failed' : 'done';
      const final = ended ? this.content({ item: ended, phase }, 0, 0, false) : { ...this.shown, phase, status: t(STATUS_TEXT[phase]), running: 0, waiting: 0, counts: this.counts(0, 0) };
      this.endShown(final, this.deps.now() + LIVE_ACTIVITY_LINGER_MS);
      return;
    }
    if (!this.appActive && !this.shown) return; // nothing new starts from the background
    const currentKey = conversationKey(current.item.backendId, current.item.id);
    if (currentKey !== this.titled) {
      this.titled = currentKey;
      this.deps.wantTitle(current.item.backendId, current.item.id);
    }
    const content = this.content(current, running.length, waiting.length, running.length + waiting.length > 1);
    const stale = !this.appActive;
    if (this.shown && this.shownStale === stale && sameContent(this.shown, content)) return;
    this.shown = content;
    this.shownStale = stale;
    // Suspended, the app stops updating it once its background time runs out.
    const staleAt = stale ? this.deps.now() + LIVE_ACTIVITY_STALE_MS : undefined;
    this.run(() => this.deps.presenter.show(content, staleAt));
  }

  /** The listed conversations of every backend whose list came from the backend itself. */
  private items(): ConversationItem[] {
    const items: ConversationItem[] = [];
    for (const [backendId, data] of Object.entries(this.deps.conversations.byBackend.get())) {
      if (!data.loadedAt || data.fromCache || this.deps.listed?.(backendId) === false) continue;
      for (const item of data.conversations) if (listedConversation(item)) items.push(item);
    }
    return items;
  }

  /** Remembers the conversation that stopped running or waiting last, and how. */
  private trackEnds(items: readonly ConversationItem[]): void {
    for (const item of items) {
      const key = conversationKey(item.backendId, item.id);
      const before = this.statuses.get(key);
      this.statuses.set(key, item.status);
      if (before && ACTIVE.has(before) && !ACTIVE.has(item.status)) this.lastEnded = { key, failed: item.status === 'failed' };
    }
  }

  private endedItem(): ConversationItem | undefined {
    const key = this.lastEnded?.key;
    if (!key) return undefined;
    for (const data of Object.values(this.deps.conversations.byBackend.get())) {
      const found = data.conversations.find((item) => conversationKey(item.backendId, item.id) === key);
      if (found) return found;
    }
    return undefined;
  }

  private content(current: Pick, running: number, waiting: number, several: boolean): LiveActivityContent {
    const { item, phase } = current;
    const data = this.deps.conversations.byBackend.get()[item.backendId];
    const workspace = data?.workspaces.find((entry) => entry.id === item.workspaceId)?.name.trim() ?? '';
    const backend = this.deps.backendName(item.backendId).trim();
    return {
      phase,
      // A private conversation shows nothing of itself: the Lock Screen is visible to anyone.
      title: item.ephemeral ? t('private.badge') : item.title?.trim() || workspace || 'TodeX',
      detail: [item.ephemeral ? '' : workspace, backend].filter(Boolean).join(' · '),
      status: t(STATUS_TEXT[phase]),
      running,
      waiting,
      counts: this.counts(running, waiting),
      paused: t('liveActivity.paused'),
      url: liveActivityUrl(several ? null : { backendId: item.backendId, conversationId: item.id }),
    };
  }

  private counts(running: number, waiting: number): string {
    return running || waiting ? t('liveActivity.counts', { running, waiting }) : t('liveActivity.allDone');
  }

  private endShown(content: LiveActivityContent | null, dismissAt?: number): void {
    this.shown = null;
    this.shownStale = false;
    this.lastEnded = null;
    this.run(() => this.deps.presenter.end(content, dismissAt));
  }

  private run(call: () => Promise<void>): void {
    this.queue = this.queue.then(call).catch((error: unknown) => this.deps.report?.(error));
  }
}

function sameContent(a: LiveActivityContent, b: LiveActivityContent): boolean {
  return a.phase === b.phase && a.title === b.title && a.detail === b.detail && a.status === b.status
    && a.running === b.running && a.waiting === b.waiting && a.counts === b.counts && a.paused === b.paused && a.url === b.url;
}
