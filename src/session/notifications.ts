import { AGENT_SSH_HOST_GRANT_KIND } from '@todex/protocol/ssh';
import { DESKTOP_BROWSER_ACTION_KIND, DESKTOP_BROWSER_GRANT_KIND, DESKTOP_BROWSER_HOST_KIND, DESKTOP_CAMERA_KIND } from '@todex/protocol/agentDesktop';
import type { ConversationRuntime } from '@todex/protocol/conversationRuntime';
import { permissionRequestSummary, type PendingRequest } from '@todex/protocol/todex';
import { AppState } from 'react-native';
import { t } from '../i18n';
import { pendingRequestOf } from './chat';
import { conversationKey, listedConversation, type BackendConversations, type ConversationItem, type ConversationStatus } from './conversations';
import type { AppStateSource } from './links';
import type { PushChannel } from './pushChannel';
import type { FeedEntry, FeedStatus } from './notificationFeed';
import { createStore, type Store } from './store';

// Ported from the desktop's `session/completionNotifications.ts` and the
// triggers in `session/useTodeXSession.ts` (turn settle, request alerts).

const BODY_MAX_LENGTH = 160;
/** Settled turns and requests remembered for dedupe (the desktop keeps 2000 settled turns). */
const REMEMBERED_MAX = 2000;

type Translate = typeof t;

const oneLine = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
const clip = (text: string): string => (text.length > BODY_MAX_LENGTH ? `${text.slice(0, BODY_MAX_LENGTH)}…` : text);
const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? { ...value } : {});

/** Reply excerpt shown as a finished turn's body (the newest reply); falls back to a generic line. */
export function completionNotificationBody(runtime: ConversationRuntime): string {
  // The runtime's timeline is newest first.
  const reply = runtime.timeline.find((entry) => entry.kind === 'incoming' && entry.subtitle.trim());
  return clip(oneLine(reply?.subtitle)) || t('notify.completedFallback');
}

/** The failure text of a failed turn (the timeline's `turn.failed` row), clipped; a generic line without one. */
export function failureNotificationBody(runtime: ConversationRuntime): string {
  const failure = runtime.timeline.find((entry) => entry.title === 'turn.failed' && entry.subtitle.trim());
  return clip(oneLine(failure?.subtitle)) || t('notify.failedFallback');
}

/** Request kinds that ask the user for an answer (Claude `AskUserQuestion` as `user_input`, MCP elicitations, Pi extension prompts) rather than for an approval. */
const QUESTION_REQUEST_KINDS = new Set(['user_input', 'elicitation', 'extension_ui']);

export type RequestNotificationKind = 'approval' | 'question';

export function requestNotificationKind(request: PendingRequest): RequestNotificationKind {
  return typeof request.data.kind === 'string' && QUESTION_REQUEST_KINDS.has(request.data.kind) ? 'question' : 'approval';
}

/** The backend titles its agent tool approvals (SSH host, desktop browser, camera) in English: build them from the details (the desktop's `agentToolRequestTitle`). */
export function agentToolRequestTitle(request: PendingRequest, translate: Translate = t): string | undefined {
  const details = record(request.data.details);
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  const kind = request.data.kind;
  if (kind === AGENT_SSH_HOST_GRANT_KIND) {
    if (details.local === true) return translate('agentSsh.localGrantTitle');
    if (text(details.host)) return translate('agentSsh.hostGrantTitle', { host: text(details.host) });
  }
  if (kind === DESKTOP_BROWSER_GRANT_KIND && text(details.host)) return translate('agentBrowser.grantTitle', { host: text(details.host) });
  if (kind === DESKTOP_CAMERA_KIND && text(details.host)) return translate('camera.grantTitle', { host: text(details.host) });
  if (kind === DESKTOP_BROWSER_ACTION_KIND && text(details.action)) return translate('agentBrowser.actionTitle', { action: text(details.action) });
  // A site beyond the backend's computer, on first open (`desktop_browser_host`).
  if (kind === DESKTOP_BROWSER_HOST_KIND && text(details.host)) {
    return translate(details.localNetwork === true ? 'agentBrowser.hostLocalTitle' : 'agentBrowser.hostTitle', { host: text(details.host) });
  }
  return undefined;
}

/** The question a question card asks, if the request carries one. */
function requestQuestionText(request: PendingRequest): string {
  const details = record(request.data.details);
  if (Array.isArray(details.questions)) {
    return details.questions.map((question: unknown) => {
      const item = record(question);
      return oneLine(item.question) || oneLine(item.header);
    }).filter(Boolean).join(' / ');
  }
  return oneLine(details.message) || oneLine(details.title) || oneLine(request.title);
}

/** What an approval or question card asks, as a notification body. */
export function requestNotificationBody(request: PendingRequest): string {
  if (requestNotificationKind(request) === 'question') return clip(requestQuestionText(request) || t('notify.questionFallbackTouch'));
  const summary = permissionRequestSummary(request);
  const command = summary.command ? oneLine(summary.command) : '';
  return clip(command ? `${t('runStatus.runCommand')}: ${command}`
    : summary.tool ? t('runStatus.useTool', { tool: summary.tool })
      : agentToolRequestTitle(request) ?? (request.title || t('chat.permissionApproval')));
}

/** Notification title naming the conversation and what it is waiting for. */
export function requestNotificationTitle(request: PendingRequest, name: string): string {
  return requestNotificationKind(request) === 'question' ? t('notify.questionTitle', { name }) : t('notify.approvalTitle', { name });
}

export type NotificationTarget = { backendId: string; conversationId: string };

export type DeviceNotification = {
  /** Stable per alert: posting it again replaces it, and it is withdrawn by this id. */
  id: string;
  title: string;
  body: string;
  target: NotificationTarget;
};

export type NotificationPermission = 'granted' | 'denied' | 'unsupported';

/** What turning alerts on came to: a permission, or `failed` when the system call itself threw. */
export type NotificationToggleResult = NotificationPermission | 'failed';

/** The system's notifications (`platform/notifications.ts`; a fake in tests). */
export type NotificationPresenter = {
  supported: () => boolean;
  requestPermission: () => Promise<NotificationPermission>;
  present: (notification: DeviceNotification) => Promise<void>;
  dismiss: (id: string) => Promise<void>;
};

/** A store read but never written here. */
export type ReadableStore<T> = Pick<Store<T>, 'get' | 'subscribe'>;

/** What the notifier reads of an open chat (`ChatSession`). */
export type WatchedChat = {
  readonly backendId: string;
  readonly state: ReadableStore<{ conversationId: string; runtime: ConversationRuntime | null }>;
};

export type NotificationDeps = {
  presenter: NotificationPresenter;
  preferences: { state: ReadableStore<{ notifications: boolean }>; setNotifications: (enabled: boolean) => void };
  conversations: { byBackend: ReadableStore<Record<string, BackendConversations>> };
  /** The chat sessions open now (`openChatSessions`). */
  chats: ReadableStore<readonly WatchedChat[]>;
  /** Paired backends, for registering a push token. */
  backendIds: () => readonly string[];
  pushChannel: PushChannel;
  /** Unexpected failures (posting, registering); never message text. */
  report?: (error: unknown) => void;
  /** The in-app history (`session/notificationFeed.ts`): every alert raised out of sight goes there, whether or not device alerts are on. */
  feed?: { add: (entry: FeedEntry) => void };
};

type AlertContent = { title: string; body: string; ephemeral?: boolean };

const RUNNING: ReadonlySet<ConversationRuntime['status']> = new Set(['running', 'waitingPermission']);

/**
 * Device alerts for conversation events, as the desktop's
 * `completionNotifications` raises them:
 *
 * - Open conversations (a `ChatSession`) follow the desktop: a turn the
 *   session saw running that completes alerts once with the reply excerpt
 *   (a replayed page never does: it projects into a fresh runtime that was
 *   not running); each pending permission request or question alerts once
 *   per request id, and its alert is withdrawn once the request leaves
 *   `pendingPermissions` (answered here or elsewhere). New on the phone: a
 *   failed turn alerts too, with the failure text.
 * - Other conversations only have their manifests (history is end-to-end
 *   encrypted and not loaded): a status change between two list refreshes
 *   alerts without content (running → idle finished, → waiting_permission
 *   needs approval, → failed failed). A backend's first load after start is
 *   the baseline and never alerts, nor does a change an open chat already
 *   announced.
 *
 * Nothing alerts while the user looks at that conversation (its screen is
 * focused and the app active); opening it withdraws its alerts. A private
 * conversation is announced with the desktop's generic `private.notify*`
 * texts and no body.
 */
export class NotificationService {
  /** The conversation on screen (set by `NotificationBridge`). */
  readonly viewed: Store<NotificationTarget | null> = createStore<NotificationTarget | null>(null);
  /** Conversations also on screen beside it (side chats in the workbench), registered with {@link view}. */
  readonly alsoViewed: Store<readonly NotificationTarget[]> = createStore<readonly NotificationTarget[]>([]);
  private appActive = true;
  private readonly watches = new Map<WatchedChat, () => void>();
  /** Turns already settled (alerted or not), per conversation and turn. */
  private readonly settledTurns = new Set<string>();
  /** Requests already announced, by backend and request id. */
  private readonly notifiedRequests = new Set<string>();
  /** Request alerts posted, by notification id, with their conversation. */
  private readonly requestAlerts = new Map<string, { key: string; requestId: string }>();
  /** Alerts posted per conversation, withdrawn when it is opened. */
  private readonly posted = new Map<string, Set<string>>();
  /** Statuses of the last list seen per backend; absent before a backend's first load. */
  private readonly listStatuses = new Map<string, Map<string, ConversationStatus>>();
  /** Status changes an open chat already announced, so the list does not again. */
  private readonly announced = new Map<string, ConversationStatus>();

  constructor(private readonly deps: NotificationDeps) {}

  attach(appState: AppStateSource = AppState): () => void {
    this.appActive = appState.currentState === 'active' || appState.currentState == null;
    const subscription = appState.addEventListener('change', (state) => {
      this.appActive = state === 'active';
      if (this.appActive) this.withdrawViewed();
    });
    const stopChats = this.deps.chats.subscribe(() => this.syncChats());
    const stopList = this.deps.conversations.byBackend.subscribe(() => this.onList());
    const stopViewed = this.viewed.subscribe(() => this.withdrawViewed());
    const stopAlsoViewed = this.alsoViewed.subscribe(() => this.withdrawViewed());
    this.syncChats();
    this.onList();
    return () => {
      subscription.remove();
      stopChats();
      stopList();
      stopViewed();
      stopAlsoViewed();
      for (const stop of this.watches.values()) stop();
      this.watches.clear();
    };
  }

  /**
   * Turns alerts on (asking the system first, like the desktop's
   * `setCompletionNotifications`) or off. Returns why they stayed off; a
   * system call that throws (Android's channel setup can) is reported and
   * comes back as `failed` instead of rejecting.
   */
  async setEnabled(enabled: boolean): Promise<NotificationToggleResult> {
    if (!enabled) {
      this.deps.preferences.setNotifications(false);
      await this.syncPush(false);
      return 'granted';
    }
    if (!this.deps.presenter.supported()) return 'unsupported';
    let permission: NotificationPermission;
    try {
      permission = await this.deps.presenter.requestPermission();
    } catch (error) {
      this.deps.report?.(error);
      return 'failed';
    }
    if (permission !== 'granted') return permission;
    this.deps.preferences.setNotifications(true);
    await this.syncPush(true);
    return 'granted';
  }

  private get enabled(): boolean {
    return this.deps.preferences.state.get().notifications;
  }

  /** Marks `target` as on screen beside the main chat until the returned function runs. */
  view(target: NotificationTarget): () => void {
    const entry = { backendId: target.backendId, conversationId: target.conversationId };
    this.alsoViewed.set((current) => [...current, entry]);
    return () => this.alsoViewed.set((current) => current.filter((other) => other !== entry));
  }

  private onScreen(): NotificationTarget[] {
    const viewed = this.viewed.get();
    return [...(viewed ? [viewed] : []), ...this.alsoViewed.get()];
  }

  private viewing(target: NotificationTarget): boolean {
    return this.appActive && this.onScreen().some((viewed) => viewed.backendId === target.backendId && viewed.conversationId === target.conversationId);
  }

  private async syncPush(enabled: boolean): Promise<void> {
    const channel = this.deps.pushChannel;
    try {
      const token = enabled ? await channel.deviceToken() : null;
      for (const backendId of this.deps.backendIds()) {
        if (token) await channel.register(backendId, token);
        else if (!enabled) await channel.unregister(backendId);
      }
    } catch (error) {
      this.deps.report?.(error);
    }
  }

  // Open conversations.

  private syncChats(): void {
    const open = new Set(this.deps.chats.get());
    for (const [chat, stop] of this.watches) {
      if (open.has(chat)) continue;
      stop();
      this.watches.delete(chat);
    }
    for (const chat of open) {
      if (this.watches.has(chat)) continue;
      let previous = chat.state.get().runtime;
      this.onChat(chat, null, previous);
      this.watches.set(chat, chat.state.subscribe(() => {
        const runtime = chat.state.get().runtime;
        if (runtime === previous) return;
        const before = previous;
        previous = runtime;
        this.onChat(chat, before, runtime);
      }));
    }
  }

  private onChat(chat: WatchedChat, before: ConversationRuntime | null, runtime: ConversationRuntime | null): void {
    const conversationId = chat.state.get().conversationId;
    if (!runtime || !conversationId) return;
    const target = { backendId: chat.backendId, conversationId };
    const key = conversationKey(chat.backendId, conversationId);
    // Settled turns (the desktop's `firstSettle && !replayed`): only a turn
    // this session saw running counts; history pages project into a fresh
    // runtime, so a replayed settle never alerts.
    if (before && before.conversationId === runtime.conversationId && RUNNING.has(before.status)
      && (runtime.status === 'completed' || runtime.status === 'failed')) {
      const turnKey = `${key}:${before.activeTurnId || `@${runtime.appliedSequence}`}`;
      if (!this.settledTurns.has(turnKey)) {
        remember(this.settledTurns, turnKey);
        const failed = runtime.status === 'failed';
        this.announced.set(key, failed ? 'failed' : 'idle');
        this.notify(target, `${failed ? 'failed' : 'done'}:${turnKey}`, failed ? 'error' : 'success', () => {
          const item = this.item(target);
          if (item?.ephemeral) return { title: t(failed ? 'private.notifyFailed' : 'private.notifyReply'), body: '', ephemeral: true };
          const name = this.name(target, item);
          return failed
            ? { title: t('notify.failedTitle', { name }), body: failureNotificationBody(runtime) }
            : { title: name, body: completionNotificationBody(runtime) };
        });
      }
    }
    // Requests: withdraw the alerts of those that left (answered anywhere),
    // unless the runtime was only reprojected (new keys, a reload).
    const pending = new Set(runtime.pendingPermissions.map((permission) => permission.id));
    const reprojected = before !== null && runtime.appliedSequence < before.appliedSequence;
    if (!reprojected) {
      for (const [id, alert] of [...this.requestAlerts]) {
        if (alert.key === key && !pending.has(alert.requestId)) this.withdraw(id);
      }
    }
    for (const permission of runtime.pendingPermissions) {
      const requestKey = `${chat.backendId}:${permission.id}`;
      if (this.notifiedRequests.has(requestKey)) continue;
      remember(this.notifiedRequests, requestKey);
      const request = pendingRequestOf(conversationId, permission);
      if (!request) continue;
      this.announced.set(key, 'waiting_permission');
      const id = `request:${requestKey}`;
      const posted = this.notify(target, id, 'information', () => {
        const item = this.item(target);
        const question = requestNotificationKind(request) === 'question';
        if (item?.ephemeral) return { title: t(question ? 'private.notifyQuestion' : 'private.notifyPermission'), body: '', ephemeral: true };
        return { title: requestNotificationTitle(request, this.name(target, item)), body: requestNotificationBody(request) };
      });
      if (posted) this.requestAlerts.set(id, { key, requestId: permission.id });
    }
  }

  // Other conversations: manifest status changes.

  private readonly listRefs = new Map<string, readonly ConversationItem[]>();

  private onList(): void {
    const byBackend = this.deps.conversations.byBackend.get();
    let chatKeys: Set<string> | null = null;
    for (const [backendId, data] of Object.entries(byBackend)) {
      // The first load is the baseline.
      if (!data.loadedAt) continue;
      if (this.listRefs.get(backendId) === data.conversations) continue;
      this.listRefs.set(backendId, data.conversations);
      const before = this.listStatuses.get(backendId);
      if (before && before.size === data.conversations.length && data.conversations.every((item) => before.get(item.id) === item.status)) continue;
      this.listStatuses.set(backendId, new Map(data.conversations.map((item) => [item.id, item.status])));
      if (!before) continue;
      chatKeys ??= new Set(this.deps.chats.get().map((chat) => conversationKey(chat.backendId, chat.state.get().conversationId)));
      for (const item of data.conversations) {
        const previous = before.get(item.id);
        if (previous === undefined || previous === item.status || !listedConversation(item)) continue;
        this.onStatus(item, previous, chatKeys);
      }
    }
  }

  private onStatus(item: ConversationItem, previous: ConversationStatus, chatKeys: ReadonlySet<string>): void {
    const target = { backendId: item.backendId, conversationId: item.id };
    const key = conversationKey(item.backendId, item.id);
    if (previous === 'waiting_permission') {
      // No longer waiting: its request alerts no longer apply.
      for (const [id, alert] of [...this.requestAlerts]) if (alert.key === key) this.withdraw(id);
    }
    if (item.status === 'running') {
      this.announced.delete(key);
      return;
    }
    const kind = item.status === 'idle' && (previous === 'running' || previous === 'waiting_permission') ? 'done'
      : item.status === 'waiting_permission' ? 'waiting'
        : item.status === 'failed' ? 'failed' : null;
    if (!kind) return;
    if (this.announced.get(key) === item.status) {
      this.announced.delete(key);
      return;
    }
    // An open chat announces its own events, with their content.
    if (chatKeys.has(key)) return;
    const id = `${kind}:${key}:${item.lastSequence}`;
    const posted = this.notify(target, id, kind === 'done' ? 'success' : kind === 'waiting' ? 'information' : 'error', () => {
      if (item.ephemeral) {
        return { title: t(kind === 'done' ? 'private.notifyReply' : kind === 'waiting' ? 'private.notifyPermission' : 'private.notifyFailed'), body: '', ephemeral: true };
      }
      const name = this.name(target, item);
      if (kind === 'waiting') return { title: t('notify.approvalTitle', { name }), body: '' };
      if (kind === 'failed') return { title: t('notify.failedTitle', { name }), body: t('notify.failedFallback') };
      return { title: name, body: t('notify.completedFallback') };
    });
    if (posted && kind === 'waiting') this.requestAlerts.set(id, { key, requestId: '' });
  }

  // Posting and withdrawing.

  /**
   * Records an alert in the in-app history and posts it, unless the user is
   * looking at the conversation (and, for posting, unless alerts are off);
   * true when posted.
   */
  private notify(target: NotificationTarget, id: string, status: FeedStatus, content: () => AlertContent): boolean {
    if (this.viewing(target)) return false;
    if (!this.enabled && !this.deps.feed) return false;
    const { title, body, ephemeral } = content();
    this.deps.feed?.add({
      kind: 'conversation',
      status,
      title,
      description: body,
      backendId: target.backendId,
      conversationId: target.conversationId,
      ...(ephemeral ? { ephemeral: true } : {}),
    });
    if (!this.enabled) return false;
    const key = conversationKey(target.backendId, target.conversationId);
    let ids = this.posted.get(key);
    if (!ids) {
      ids = new Set();
      this.posted.set(key, ids);
    }
    ids.add(id);
    this.deps.presenter.present({ id, title, body, target }).catch((error: unknown) => this.deps.report?.(error));
    return true;
  }

  private withdraw(id: string): void {
    this.requestAlerts.delete(id);
    for (const ids of this.posted.values()) ids.delete(id);
    this.deps.presenter.dismiss(id).catch((error: unknown) => this.deps.report?.(error));
  }

  /** The conversations on screen have nothing left to announce. */
  private withdrawViewed(): void {
    if (!this.appActive) return;
    for (const viewed of this.onScreen()) {
      const ids = this.posted.get(conversationKey(viewed.backendId, viewed.conversationId));
      if (ids) for (const id of [...ids]) this.withdraw(id);
    }
  }

  private item(target: NotificationTarget): ConversationItem | undefined {
    return this.deps.conversations.byBackend.get()[target.backendId]?.conversations.find((entry) => entry.id === target.conversationId);
  }

  /** The conversation's title, else its workspace's name, else the app's (as the desktop names them). */
  private name(target: NotificationTarget, item: ConversationItem | undefined): string {
    const workspace = item ? this.deps.conversations.byBackend.get()[target.backendId]?.workspaces.find((entry) => entry.id === item.workspaceId) : undefined;
    return item?.title?.trim() || workspace?.name.trim() || 'TodeX';
  }
}

/** Adds to a bounded set, forgetting the oldest entry past the limit. */
function remember(set: Set<string>, value: string): void {
  set.add(value);
  if (set.size > REMEMBERED_MAX) {
    const oldest = set.values().next();
    if (!oldest.done) set.delete(oldest.value);
  }
}
