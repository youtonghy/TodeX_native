import {
  adoptConversationRuntimeControlEvents,
  adoptConversationRuntimeTurn,
  applyConversationRuntimeEvents,
  createConversationRuntime,
  hydrateConversationRuntimeEvents,
  parseFollowUpQueue,
  parseSubscribeControlState,
  prependConversationRuntimeEvents,
  type ConversationRuntime,
  type ExtensionEditorRequest,
  type ExtensionNotice,
  type RuntimePermission,
  type SubscribeControlState,
} from '@todex/protocol/conversationRuntime';
import {
  canonicalConversationEventType,
  HISTORY_ENCRYPTION_CAPABILITY,
  normalizeConversationEvent,
  toAgentEventEnvelope,
  type ConversationEvent,
  type ConversationManifest,
  type ConversationReplay,
  type ConversationSchedule,
  type PermissionMode,
  type PromptAfterPlan,
  type PromptContentRef,
  type PromptReplan,
  CONVERSATION_BACKGROUND_TASKS_STOP,
  CONVERSATION_RUNTIME_STOP,
  type CheckpointPreview,
  type PromptSkillRef,
  type ProviderCapabilities,
  type ProviderKind,
  type RollbackMode,
  type RollbackResult,
  type WorkMode,
} from '@todex/protocol/v2';
import { ConversationEventBatcher, scheduleAnimationFrame, type FrameScheduler } from '@todex/protocol/frameBatch';
import { historyEventsNeedDecryption, historyRetryPrompt, historyRetryRequest, historyRetrySequence, parseFrames, type HistoryDecryptor, type HistoryFrames, type HistoryWireEvent } from '@todex/protocol/historyEncryption';
import { conversationRollbackFrame, followUpQueueFrame } from '@todex/protocol/conversationCommands';
import { mergeTurnOutline, newestLabeledTurn, newestUnlabeledTurn, type TurnOutline } from '@todex/protocol/turnOutline';
import { classifyPendingRequest, createRequestId, permissionDecision, type PendingRequest, type PermissionOption } from '@todex/protocol/todex';
import { t } from '../i18n';
import { ProtocolCommandError } from './commands';
import type { HistoryLinks } from './historyKeys';
import { historyErrorMessage } from './historyKeys';
import type { LinkHandle } from './link';
import { HISTORY_CACHE_REOPEN_GAP, type HistoryTailCache } from './historyCache';
import { hasUserMessage, turnStartFloor } from './historyWindow';
import type { GoalAction } from './composerSuggestions';
import { backendRateLimitState } from './followUps';
import { activeSchedule, formatScheduleTime, setConversationSchedule } from './schedules';
import { claudeRegionError, type ClaudeRegionBlock } from './claudeRegion';
import { createStore, type Store } from './store';
import type { ConversationRuntimeCache } from './runtimeCache';
import { receiptScope, type SentAttachmentReceipts } from './sentAttachments';
import { perfMark } from '../dev/jsBlockProbe';
import { editorRequestCurrent, PiExtensionEffects } from './piExtension';

/**
 * Events per history page (a page also caps at ~8 MiB server-side): the
 * desktop's `HISTORY_PAGE_LIMIT`. Every page is a round trip of its own,
 * twice as long through a device group relay, and an open waits for all the
 * pages of its turn, so they are as large as one decrypt pass on the JS
 * thread comfortably allows.
 */
export const HISTORY_PAGE = 300;
/**
 * Events in the first page an open fetches. A history page travels
 * uncompressed inside the sealed link, so on a slow link its size, not the
 * round trip, is what an open waits for: most windows find their prompt in
 * this many events, and a longer turn pages on in `HISTORY_PAGE`s, so it
 * costs no more round trips than one size for all pages. The phone's own: the
 * desktop opens with one `HISTORY_PAGE_LIMIT` page.
 */
const OPEN_PAGE = 100;
/**
 * Dialogs below the window read back per subscribe at most (one request
 * each): a conversation rarely has more than one or two waiting.
 */
const CONTROL_READS = 8;
const FORWARD_PAGE = 200;
/** Events per page when expanding a folded step group (the desktop's `hydrateProcessGroup`). */
const DETAIL_PAGE = 500;
/**
 * Upper bound on pages one open or "load earlier" fetches while completing a
 * turn (about 2,000 events); a turn longer than that shows "load earlier" for
 * the rest.
 */
const TURN_PAGES = 7;
/**
 * Events per page when looking for a running turn's start: only plaintext
 * lifecycle envelopes are read, nothing is decrypted (the desktop's turn
 * boundary pages).
 */
const TURN_SEARCH_PAGE = 1000;
/**
 * Jumping to a turn below the window (the desktop's `revealTurn`): pages of
 * at most `TURN_REVEAL_PAGE` events reaching `TURN_REVEAL_CONTEXT` events
 * past the prompt, at most `TURN_REVEAL_PAGES` of them, landed in one update.
 */
const TURN_REVEAL_PAGE = 1000;
const TURN_REVEAL_PAGES = 50;
const TURN_REVEAL_CONTEXT = 20;
/** The turn outline's pages (`GET …/turns`): the desktop's `TURN_OUTLINE_PAGE_LIMIT` / `TURN_OUTLINE_MAX_PAGES`. */
const TURN_OUTLINE_PAGE = 100;
const TURN_OUTLINE_PAGES = 20;
/** A rollback rewrites workspace files: the desktop waits up to 2 minutes for its answer. */
const ROLLBACK_TIMEOUT_MS = 120_000;
/**
 * A page's events are decrypted in slices of this many, and the JS thread is
 * given back once a slice ran past `DECRYPT_SLICE_MS`: a 300-event page of
 * long replies takes about 300 ms on a phone, which touches would otherwise
 * wait out.
 */
const DECRYPT_SLICE = 24;
const DECRYPT_SLICE_MS = 16;

/** Gives the JS thread back for a moment (a timer turn). */
const yieldTurn = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });
const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

type Detail = 'summary' | 'full';

export type ChatTarget =
  // `provider`: the conversation's agent, whose capabilities gate queue and control commands.
  | { kind: 'conversation'; conversationId: string; workspaceId: string; lastSequence: number; running: boolean; readOnly: boolean; provider?: ProviderKind }
  | { kind: 'draft'; workspaceId: string; workspacePath: string; scratch: boolean; provider: ProviderKind };

export type ChatState = {
  conversationId: string;
  runtime: ConversationRuntime | null;
  opening: boolean;
  /** Events below the floor stay unloaded until `loadEarlier`. */
  hasEarlier: boolean;
  loadingEarlier: boolean;
  sending: boolean;
  /** Cancel request in flight for the active turn. */
  stopping: boolean;
  error: string;
  readOnly: boolean;
  /** The conversation's schedule (from its manifest): while active, messages are queued until its time. */
  schedule: ConversationSchedule | null;
  /** Something to know that is not an error (a message queued until a usage limit resets). */
  notice: { title: string; description: string } | null;
  /**
   * Claude Code refused to run where the backend connects from (the
   * desktop's `claudeRegionBlock`): explained in a dialog, not as an error.
   */
  regionBlock: ClaudeRegionBlock | null;
  /**
   * Text a Pi extension offered for the composer (a live `setEditorText`,
   * the desktop's `pendingPluginDrafts`), until the composer applied or
   * dismissed it, or the runtime withdrew it.
   */
  editorRequest: ExtensionEditorRequest | null;
  /** The Pi background run is being stopped (the desktop's `stoppingProviderRuntimes`). */
  stoppingRuntime: boolean;
  /**
   * The message being sent, or one whose acknowledgement was lost (`unknown`)
   * until the journal shows whether it arrived: the composer keeps its draft
   * and stays locked meanwhile (the desktop's `submissionStatus`).
   */
  submission: PendingSubmission | null;
  /**
   * How the last unconfirmed send ended: `delivered` (its turn is in the
   * journal, the composer drops the draft) or not (the draft is the
   * composer's again). Taken by the composer with `takeSettled`.
   */
  settled: { requestId: string; delivered: boolean } | null;
};

/**
 * A message on its way (the desktop's `pendingV2Submissions`). `requestId` is
 * the prompt command's id, which the backend records as the turn's
 * `clientRequestId`, or the queued item's `itemId`, which it records the same
 * way once the item starts.
 */
export type PendingSubmission = {
  phase: 'sending' | 'unknown';
  kind: 'prompt' | 'queue';
  requestId: string;
  conversationId: string;
  text: string;
  content: readonly PromptContentRef[];
  skills: readonly PromptSkillRef[];
  /** A queued message's `conversation.queue.add` payload, sent again under the same `itemId` to settle it. */
  queuePayload?: Record<string, unknown>;
};

/** How a send ended: accepted, refused (the draft stays), or unconfirmed (the draft stays, locked, until `reconcile`). */
export type SendResult = 'sent' | 'refused' | 'unknown';

/**
 * Unconfirmed sends of chats that closed before they settled, by backend and
 * conversation, so the next chat opened on the conversation settles them
 * (the desktop keeps them for the session's lifetime).
 */
const unconfirmedSubmissions = new Map<string, PendingSubmission>();
const submissionKey = (backendId: string, conversationId: string) => `${backendId}\n${conversationId}`;
/** The ACK can be lost while the backend still journals the prompt: one settle window before concluding it never arrived (the desktop's 4 s). */
export const RECONCILE_SETTLE_MS = 4_000;

/** Edits of the backend's follow-up queue the queue card offers. */
export type QueueEdit = 'remove' | 'clear' | 'pause' | 'resume';

export type ChatDeps = {
  links: HistoryLinks;
  decryptor: (backendId: string) => Promise<Pick<HistoryDecryptor, 'decryptEvents' | 'prefetchKeys'>>;
  /** The backend created the draft's conversation, titled `title` (from the first message; '' for none). */
  onCreated: (backendId: string, manifest: ConversationManifest, title: string) => void;
  /** The conversation has no title yet (created without a message: scheduled, private); locked titles are not untitled. */
  untitled?: (backendId: string, conversationId: string) => boolean;
  /** An untitled conversation took its title from the first message sent here. */
  onTitled?: (backendId: string, manifest: ConversationManifest, title: string) => void;
  /** Ids for queued messages (tests pin them). */
  newItemId?: () => string;
  /** Ids for prompt commands, their `clientRequestId` (tests pin them). */
  newRequestId?: () => string;
  /** Waits out `reconcile`'s settle window (tests run it sooner). */
  wait?: (ms: number) => Promise<void>;
  /** New history keys arrived for a backend (rows that were locked may open). */
  onUnlocked?: (listener: (backendId: string, conversationIds?: readonly string[]) => void) => () => void;
  /** A Pi extension's notice arrived live (the desktop toasts it); replays only fill the panel's log. */
  onExtensionNotice?: (backendId: string, conversationId: string, notice: ExtensionNotice) => void;
  /** Smart work mode: Claude Code's plan was approved and execution started (`live` separates stream from replay). */
  onPlanHandoff?: (backendId: string, conversationId: string, sequence: number, live: boolean) => void;
  /** Smart work mode: Claude Code entered Plan mode again on its own (`plan_reentered`). */
  onPlanReentered?: (backendId: string, conversationId: string, sequence: number, live: boolean) => void;
  /** Turn finished cleanly: one-shot Smart work mode exits unless `deferredHandoff` held execution until next turn. */
  onTurnCompleted?: (backendId: string, conversationId: string, sequence: number, deferredHandoff: boolean) => void;
  /** When buffered live events are applied (the next frame; tests run it sooner). */
  schedule?: FrameScheduler;
  /** The local ciphertext cache: a conversation opens from it before the journal answers. */
  cache?: Pick<HistoryTailCache, 'read' | 'capture' | 'discard'>;
  /** Pure-memory LRU of decrypted runtimes so switching back to a recent conversation renders immediately. */
  runtimeCache?: Pick<ConversationRuntimeCache, 'get' | 'set' | 'forgetConversation'>;
  /** Gives the JS thread back between slices of a page's decryption (tests run it sooner). */
  yieldTurn?: () => Promise<void>;
  /** The backend keeps history end-to-end encrypted, so a retry must carry the original request. */
  encrypted?: (backendId: string) => boolean;
  /**
   * Items every prompt carries besides the composer's, read once the
   * conversation exists (a side chat's live transcript, the desktop's
   * `liveTranscripts.sync` before a send); a throw fails the send.
   */
  promptExtras?: (backendId: string, conversationId: string) => Promise<PromptContentRef[]>;
  /** The backend accepted a prompt that carried `extras`. */
  onPromptAccepted?: (backendId: string, conversationId: string, extras: readonly PromptContentRef[]) => void;
  /** A private (`ephemeral`) conversation: no checkpoints, no rollback. */
  isPrivate?: (backendId: string, conversationId: string) => boolean;
  /**
   * Attachments of sent messages (the desktop's sent attachment receipts):
   * fed the prompts sent and the events read here, and asked which shown
   * messages to read back in full detail. `ephemeral` says whether the
   * conversation is private, whose receipts are never stored.
   */
  receipts?: { store: SentAttachmentReceipts; ephemeral: (backendId: string, conversationId: string) => boolean };
};

/** How a rollback ended: `result` once the backend answered, else null (the reason is the session's error). */
export type RollbackOutcome = RollbackResult | null;

/** The backend's `conversation.rollback` answer, checked field by field. */
export function parseRollbackResult(value: Record<string, unknown>): RollbackResult | null {
  const { conversationId, forkedFrom, mode, checkpointId, undoCheckpointId, changedFiles } = value;
  if (typeof conversationId !== 'string' || typeof checkpointId !== 'string' || typeof undoCheckpointId !== 'string') return null;
  return {
    conversationId,
    ...(typeof forkedFrom === 'string' && forkedFrom ? { forkedFrom } : {}),
    mode: mode === 'fork' ? 'fork' : 'filesOnly',
    checkpointId,
    undoCheckpointId,
    changedFiles: typeof changedFiles === 'number' && Number.isFinite(changedFiles) ? Math.max(0, Math.floor(changedFiles)) : 0,
  };
}

/** Characters of the first message a new conversation takes as its title (the desktop's). */
const TITLE_LENGTH = 18;

/** A conversation's title from its first message: one line, its first characters ('' for none). */
export function conversationTitleFrom(text: string): string {
  return Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, TITLE_LENGTH).join('').trim();
}

/** A live `conversation.event` as received, before it is decrypted. */
type LiveEvent = { payload: Record<string, unknown>; frames: unknown; live: boolean };

/** What the next prompt carries besides its text (the desktop's `v2PromptFields`). */
export type SendOptions = {
  model?: string;
  reasoningEffort?: string;
  permissionMode?: PermissionMode;
  workMode?: WorkMode;
  afterPlan?: PromptAfterPlan;
  replan?: PromptReplan;
  content?: PromptContentRef[];
  /** Catalog skills attached with `@skill:` or `#`. */
  skills?: PromptSkillRef[];
  /**
   * Send at this time instead of now (the desktop's `scheduleChat`): a draft
   * is created, the conversation is scheduled and the message held in its
   * queue with these same settings. An already scheduled conversation keeps
   * its time and holds the message with the rest.
   */
  scheduleAt?: Date;
};

/** A prompt's payload besides its conversation (the desktop's `v2PromptFields`). */
export function promptFields(text: string, options: Omit<SendOptions, 'scheduleAt'> = {}): Record<string, unknown> {
  const content = options.content ?? [];
  const skills = options.skills ?? [];
  return {
    text,
    ...(options.model ? { model: options.model } : {}),
    ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(options.permissionMode ? { permissionMode: options.permissionMode } : {}),
    ...(options.workMode ? { workMode: options.workMode } : {}),
    ...(options.afterPlan ? { afterPlan: options.afterPlan } : {}),
    ...(options.replan ? { replan: options.replan } : {}),
    ...(skills.length ? { skills } : {}),
    ...(content.length ? { content } : {}),
  };
}

/** A permission request in the form the protocol's helpers read. */
export function pendingRequestOf(conversationId: string, permission: RuntimePermission): PendingRequest | null {
  return classifyPendingRequest({
    type: 'conversation.permission.request',
    payload: { ...permission.payload, requestId: permission.id, permissionId: permission.id, conversationId },
  });
}

function commandMessage(error: unknown): string {
  if (error instanceof ProtocolCommandError) return historyErrorMessage(error.code) ?? error.message;
  return error instanceof Error ? error.message : String(error);
}

/** The chat sessions open now, for observers outside the screen that owns them (device notifications). */
export const openChatSessions: Store<readonly ChatSession[]> = createStore<readonly ChatSession[]>([]);

/**
 * One open conversation (the desktop's `ConversationRecovery` reduced to
 * what a phone needs): it opens from the journal tail on whole turns
 * (seeding the floor right below the window, so only that window projects), subscribes for live
 * events, fills gaps forward over HTTP, pages earlier history in below the
 * floor, finds the running turn when its start lies below the window, and
 * re-subscribes after reconnects. Events are decrypted and applied one batch
 * at a time, in order. A draft becomes a conversation on its first prompt.
 */
export class ChatSession {
  readonly state: Store<ChatState>;
  /**
   * Turns with a workspace checkpoint, which their reply can roll back to
   * (the desktop's `checkpointTurns`). Its own store: a change renders only
   * the rows whose flag it flips.
   */
  readonly checkpointTurns: Store<readonly string[]> = createStore<readonly string[]>([]);
  /** Where every prompt sits in the journal (the desktop's `turnOutlines`), once the turn list asked for it. */
  readonly turnOutline: Store<TurnOutline | null> = createStore<TurnOutline | null>(null);
  private outlineLoad: Promise<void> | null = null;
  private checkpointLoad: Promise<void> | null = null;
  private checkpointAgain = false;
  /** The "load earlier" or turn reveal paging in now: one at a time, as they move the same floor. */
  private earlierLoad: Promise<void> | null = null;
  private turnLookup: Promise<string> | null = null;
  private floor = 0;
  private queue: Promise<void> = Promise.resolve();
  private buffered: { event: ConversationEvent; live: boolean }[] = [];
  private filling = false;
  private closed = false;
  /**
   * Counts closes: history work started before the latest one (the desktop's
   * recovery epoch) is dropped instead of applied, cached or decrypted
   * further, also when the session was opened again meanwhile.
   */
  private epoch = 0;
  private opened = false;
  /** Applied sequence a forward fill could not get past (a hole in the journal); not refetched until it moves. */
  private stalledAt = -1;
  private stopListening: () => void = () => undefined;
  private readonly newItemId: () => string;
  private readonly newRequestId: () => string;
  private reconciling: Promise<void> | null = null;
  private cacheChecked = false;
  /**
   * Permissions this session saw resolved and whether it saw a goal update:
   * a dialog read back from below the window must not come back once its
   * answer arrived, and the window's own goal is newer than one below it.
   */
  private readonly resolvedPermissions = new Set<string>();
  private sawGoalUpdate = false;
  /** Failed turns whose region block was shown, so a replay of the same event does not show it again. */
  private readonly regionBlockedTurns = new Set<string>();
  /** Turns whose `plan_handoff` had `applied: 'next_turn'`, so their `turn.completed` does not end one-shot Smart mode. */
  private readonly deferredSmartHandoffs = new Set<string>();
  /** One-shot effects of live Pi extension events (notices, editor fills). */
  private readonly extensionEffects = new PiExtensionEffects();
  /** The cached tail shown before the journal answered: its newest event, checked against the journal. */
  private fromCache: { sequence: number; eventId: string; wholeTurn: boolean } | null = null;
  /** Bumped when a cached tail is discarded so an in-flight older-tail prepend does not touch the fresh journal window. */
  private cachePrependToken = 0;
  /** True when the session restored an in-memory runtime from `runtimeCache` before catching up online. */
  private fromMemory = false;
  /**
   * Live events wait for the next frame and are applied together, as the
   * desktop's `frameBatch` does: a streamed reply sends an event per delta,
   * and applying each on its own made a React commit (and a rebuilt timeline)
   * per event, which kept the JS thread too busy to answer touches.
   */
  private readonly live: ConversationEventBatcher<LiveEvent>;

  constructor(
    readonly backendId: string,
    private target: ChatTarget,
    private readonly deps: ChatDeps,
  ) {
    this.newItemId = deps.newItemId ?? (() => `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
    this.newRequestId = deps.newRequestId ?? (() => createRequestId('prompt'));
    this.live = new ConversationEventBatcher<LiveEvent>(
      (_conversationId, _workspaceId, events) => this.enqueue(() => this.applyLive(events)),
      (error) => this.patch({ error: commandMessage(error) }),
      deps.schedule ?? scheduleAnimationFrame,
    );
    this.state = createStore<ChatState>({
      conversationId: target.kind === 'conversation' ? target.conversationId : '',
      runtime: target.kind === 'draft' ? createConversationRuntime('', target.workspaceId) : null,
      opening: target.kind === 'conversation',
      hasEarlier: false,
      loadingEarlier: false,
      sending: false,
      stopping: false,
      error: '',
      readOnly: target.kind === 'conversation' && target.readOnly,
      schedule: null,
      notice: null,
      regionBlock: null,
      editorRequest: null,
      stoppingRuntime: false,
      submission: null,
      settled: null,
    });
  }

  private get link(): LinkHandle | undefined {
    return this.deps.links.link(this.backendId);
  }

  private get conversationId(): string {
    return this.state.get().conversationId;
  }

  /** What the conversation's agent supports on this backend (from the link's provider list). */
  capabilities(): ProviderCapabilities | undefined {
    const provider = this.target.provider;
    return provider ? this.link?.status.get().providers.find((descriptor) => descriptor.id === provider)?.capabilities : undefined;
  }

  open(): void {
    this.closed = false;
    openChatSessions.set((sessions) => (sessions.includes(this) ? sessions : [...sessions, this]));
    const stopLinks = this.deps.links.listen({
      onOpen: (link) => {
        if (link.id !== this.backendId || !this.conversationId) return;
        // Opened before the link was up: open now. Otherwise server
        // subscriptions are per socket: subscribe again where we stopped.
        // A send left unconfirmed is settled once the journal is reachable again
        // (the desktop reconciles pending submissions on reconnect).
        if (!this.opened && this.target.kind === 'conversation') void this.openTail(this.target);
        else if (this.state.get().runtime) void this.subscribe().then(() => this.reconcile());
      },
      onMessage: (link, message, raw) => {
        if (link.id !== this.backendId) return;
        const payload = message.payload ?? {};
        // The backend ended this conversation's subscription (a failed replay,
        // the conversation went away): say so and subscribe once more.
        if (message.type === 'server.error' && !message.id && payload.conversationId === this.conversationId) {
          this.patch({ error: typeof payload.message === 'string' && payload.message ? payload.message : t('rec.gapError') });
          // Events received before the error go first.
          this.live.flush();
          this.enqueue(() => this.subscribe());
          return;
        }
        if (message.type !== 'conversation.event') return;
        const event = normalizeConversationEvent(payload);
        if (!event || event.conversationId !== this.conversationId) return;
        const isLive = raw.delivery === 'live';
        if (isLive) this.extensionEffects.markLive(event);
        this.live.push(event.conversationId, '', { payload, frames: raw.frames, live: isLive });
      },
    });
    const stopUnlock = this.deps.onUnlocked?.((backendId, conversationIds) => {
      if (backendId !== this.backendId || !this.conversationId) return;
      if (conversationIds && !conversationIds.includes(this.conversationId)) return;
      this.enqueue(() => this.reload());
    }) ?? (() => undefined);
    this.stopListening = () => {
      stopLinks();
      stopUnlock();
    };
    if (this.target.kind === 'conversation') {
      // A send the previous chat here left unconfirmed.
      const key = submissionKey(this.backendId, this.target.conversationId);
      const unconfirmed = unconfirmedSubmissions.get(key);
      if (unconfirmed && !this.state.get().submission) {
        unconfirmedSubmissions.delete(key);
        this.patch({ submission: unconfirmed });
      }
      void this.openTail(this.target);
    }
  }

  /** Reprojects the loaded window (new keys may open rows that were locked). */
  private async reload(): Promise<void> {
    const runtime = this.state.get().runtime;
    if (!runtime || this.target.kind !== 'conversation') return;
    this.deps.runtimeCache?.forgetConversation(this.backendId, this.target.conversationId);
    this.fromMemory = false;
    this.buffered = [];
    this.stalledAt = -1;
    await this.openTail({ ...this.target, lastSequence: Math.max(runtime.appliedSequence, runtime.highWaterSequence) });
  }

  close(): void {
    const id = this.conversationId;
    const { runtime, hasEarlier } = this.state.get();
    if (id && runtime && runtime.timeline.length > 0 && this.deps.isPrivate?.(this.backendId, id) !== true) {
      this.deps.runtimeCache?.set(this.backendId, id, {
        runtime,
        floor: this.floor,
        hasEarlier,
        savedAt: Date.now(),
      });
    }
    this.closed = true;
    this.epoch += 1;
    this.cachePrependToken += 1;
    // A cache read or open still pending is dropped with this epoch, so the
    // next open starts over: it reads the cache again (offline it is all
    // there is) and, once a link is up, opens from the journal.
    this.cacheChecked = false;
    this.fromMemory = false;
    this.opened = false;
    this.turnLookup = null;
    this.live.discard();
    if (this.state.get().stopping) this.patch({ stopping: false });
    openChatSessions.set((sessions) => sessions.filter((session) => session !== this));
    this.stopListening();
    const submission = this.state.get().submission;
    if (submission?.phase === 'unknown') unconfirmedSubmissions.set(submissionKey(this.backendId, submission.conversationId), submission);
    // Subscriptions are per socket, not per session: while another session
    // here (the next main chat, a side chat) shows this conversation, it
    // keeps the subscription.
    const shared = openChatSessions.get().some((session) => session.backendId === this.backendId && session.state.get().conversationId === id);
    if (id && !shared) void this.link?.request('conversation.unsubscribe', { conversationId: id }).catch(() => undefined);
  }

  /**
   * Pages older history in below the floor until it reaches the previous user
   * message, so one tap shows a whole earlier task (prompt, steps and reply)
   * rather than a fixed slice of it. Stops at the journal's start, or after
   * `EARLIER_PAGES_PER_LOAD` pages for a very long task (the next tap goes on).
   */
  async loadEarlier(): Promise<void> {
    const { runtime, loadingEarlier } = this.state.get();
    if (!runtime || loadingEarlier || this.earlierLoad || this.floor <= 0 || !this.link?.api()) return;
    await this.pageEarlier(() => this.pageBack(this.floor, []));
  }

  /**
   * Pages history in until the prompt at `sequence` is loaded (the desktop's
   * `revealTurn`, for the turn list): the same whole-turn paging as "load
   * earlier", in pages sized to reach a little past the prompt, landed in one
   * update. Resolves whether the prompt is in the window now.
   */
  async revealTurn(sequence: number): Promise<boolean> {
    if (this.earlierLoad) await this.earlierLoad;
    if (this.floor < sequence) return true;
    const { runtime, loadingEarlier } = this.state.get();
    // The cached tail's older part is joining (`prependCachedOlder`): the next pick goes on from there.
    if (!runtime || loadingEarlier || this.earlierLoad || !this.link?.api()) return false;
    await this.pageEarlier(() => this.pageBack(this.floor, [], {
      reached: (_events, floor) => floor < sequence,
      pageSize: (floor) => Math.min(TURN_REVEAL_PAGE, floor - sequence + 1 + TURN_REVEAL_CONTEXT),
      maxPages: TURN_REVEAL_PAGES,
    }));
    return this.floor < sequence;
  }

  /** Runs one paging-in below the floor and prepends what it brought in one update, so a whole turn appears at once. */
  private pageEarlier(
    page: () => Promise<{ events: ConversationEvent[]; floor: number }>,
    options: { adoptOpenTurn?: boolean } = {},
  ): Promise<void> {
    const epoch = this.epoch;
    const work = (async () => {
      this.patch({ loadingEarlier: true });
      try {
        const { events, floor } = await page();
        if (this.stale(epoch)) return;
        const current = this.state.get().runtime;
        this.floor = floor;
        let next = current && events.length ? prependConversationRuntimeEvents(current, events) : current;
        if (options.adoptOpenTurn && next && !next.activeTurnId) {
          for (let index = events.length - 1; index >= 0; index -= 1) {
            const candidate = events[index];
            const type = canonicalConversationEventType(candidate);
            if (type === 'turn.completed' || type === 'turn.failed' || type === 'turn.cancelled' || type === 'turn.interrupted') break;
            if (type === 'turn.started') {
              next = adoptConversationRuntimeTurn(next, candidate);
              break;
            }
          }
        }
        this.patch({ ...(next && next !== current ? { runtime: next } : {}), hasEarlier: floor > 0 });
      } catch (error) {
        this.patch({ error: commandMessage(error) });
      } finally {
        this.patch({ loadingEarlier: false });
      }
    })().finally(() => {
      if (this.earlierLoad === work) this.earlierLoad = null;
    });
    this.earlierLoad = work;
    return work;
  }

  /**
   * Pages history below `floor` (folded process events, as the desktop's
   * history pages) onto `events` until they hold a user message (or, for a
   * turn reveal, until `reached`), then starts them at the oldest message's
   * turn so the screen shows whole exchanges. Stops at the journal's start, or
   * after `TURN_PAGES` pages for a very long turn.
   */
  private async pageBack(floor: number, loaded: readonly ConversationEvent[], options: {
    reached?: (events: readonly ConversationEvent[], floor: number) => boolean;
    pageSize?: (floor: number) => number;
    maxPages?: number;
  } = {}): Promise<{ events: ConversationEvent[]; floor: number }> {
    const api = this.link?.api();
    const reached = options.reached ?? ((events: readonly ConversationEvent[]) => hasUserMessage(events));
    const maxPages = options.maxPages ?? TURN_PAGES;
    let events = [...loaded];
    const epoch = this.epoch;
    for (let pages = 0; api && floor > 0 && pages < maxPages && !this.stale(epoch) && !reached(events, floor); pages += 1) {
      const below = floor;
      const size = options.pageSize?.(below) ?? HISTORY_PAGE;
      const page = await this.decryptedPage(api.replayEventsBefore(this.conversationId, below, size, 'summary'), 'summary', { start: true });
      // Only events below the floor are history; the window above is already loaded.
      const older = page.events.filter((event) => event.sequence <= below);
      const first = older[0]?.sequence ?? 0;
      floor = page.hasMore && first > 1 ? first - 1 : 0;
      events = [...older, ...events];
    }
    const start = turnStartFloor(events, floor);
    return { events: events.filter((event) => event.sequence > start), floor: start };
  }

  /**
   * Whether replies here can be rolled back to: the backend takes workspace
   * checkpoints (`/v2/version` `checkpoints`), and the conversation is
   * neither private nor read-only (the desktop's `loadCheckpoints` and
   * `AgentMessageActions` gates).
   */
  checkpointsAvailable(): boolean {
    const id = this.conversationId;
    return Boolean(id) && !this.state.get().readOnly && this.link?.status.get().version?.checkpoints === 1
      && this.deps.isPrivate?.(this.backendId, id) !== true;
  }

  /**
   * Reads which turns have a checkpoint (the desktop's `loadCheckpoints`):
   * when the conversation subscribes, after each `checkpoint.created` /
   * `checkpoint.restored` and after a rollback in place. Single-flight; a
   * request asked for meanwhile runs once more after it. A failure leaves the
   * list as it was; the next event retries.
   */
  loadCheckpoints(): Promise<void> {
    if (this.checkpointLoad) {
      this.checkpointAgain = true;
      return this.checkpointLoad;
    }
    const api = this.link?.api();
    const id = this.conversationId;
    if (!api || !this.checkpointsAvailable()) return Promise.resolve();
    const work = (async () => {
      try {
        const listed = await api.conversationCheckpoints(id);
        if (this.closed || id !== this.conversationId) return;
        const turns = listed.flatMap((checkpoint) => (checkpoint.kind === 'turn' && checkpoint.turnId ? [checkpoint.turnId] : []));
        const previous = this.checkpointTurns.get();
        if (previous.length !== turns.length || previous.some((turnId, index) => turnId !== turns[index])) this.checkpointTurns.set(turns);
      } catch (error) {
        console.warn('[chat] checkpoint list failed', commandMessage(error));
      }
    })().finally(() => {
      this.checkpointLoad = null;
      if (this.checkpointAgain) {
        this.checkpointAgain = false;
        void this.loadCheckpoints();
      }
    });
    this.checkpointLoad = work;
    return work;
  }

  /** What rolling the workspace back to `checkpointId` would change now (the desktop's `previewCheckpoint`). */
  async previewCheckpoint(checkpointId: string): Promise<CheckpointPreview> {
    const api = this.link?.api();
    if (!api || !this.conversationId) throw new Error(t('history.notConnected'));
    return api.checkpointPreview(this.conversationId, checkpointId);
  }

  /**
   * Rolls the workspace files back to a checkpoint (`conversation.rollback`,
   * the desktop's `rollbackConversation`); `fork` continues in a fork through
   * the checkpoint's turn. Resolves with the backend's result, or null once
   * the reason is the session's error. Never resent: a lost answer is
   * reported as unknown, since the files may have changed.
   */
  async rollback(checkpointId: string, mode: RollbackMode): Promise<RollbackOutcome> {
    const link = this.link;
    const id = this.conversationId;
    if (!link || !id || this.state.get().readOnly || this.deps.isPrivate?.(this.backendId, id)) return null;
    const status = this.state.get().runtime?.status;
    if (status === 'running' || status === 'waitingPermission') {
      this.patch({ error: t('chat.rollbackBlockedRunning') });
      return null;
    }
    try {
      const frame = conversationRollbackFrame(id, checkpointId, mode);
      const result = parseRollbackResult(await link.request(frame.type, frame.payload, ROLLBACK_TIMEOUT_MS));
      if (!result) throw new Error(t('chat.rollbackUnknown'));
      // A rollback in place moves which replies can roll back; a fork is another conversation.
      if (!result.forkedFrom) void this.loadCheckpoints();
      return result;
    } catch (error) {
      this.patch({
        error: error instanceof ProtocolCommandError && error.state === 'unknown'
          ? t('chat.rollbackUnknown')
          : `${t('chat.rollbackFailed')}: ${commandMessage(error)}`,
      });
      return null;
    }
  }

  /**
   * Reads the conversation's turn outline (the desktop's `loadTurnOutline`,
   * without its device cache): the prompts the backend lists after the newest
   * labelled one, then labels for older prompts page by page, decrypted like
   * history. Single-flight; a failure leaves the outline as it was (the turn
   * list then shows the loaded turns).
   */
  loadTurnOutline(): Promise<void> {
    if (this.outlineLoad) return this.outlineLoad;
    const api = this.link?.api();
    const id = this.conversationId;
    if (!api || !id) return Promise.resolve();
    const epoch = this.epoch;
    const work = (async () => {
      let outline = this.turnOutline.get() ?? undefined;
      const fetchPage = async (options: { afterSequence?: number; beforeSequence?: number }) => {
        const page = await api.conversationTurns(id, { ...options, limit: TURN_OUTLINE_PAGE });
        const events = await this.openSliced(page.events, parseFrames(page.frames), 'summary', epoch);
        if (!events || id !== this.conversationId) return null;
        const merged = mergeTurnOutline(outline, { sequences: page.sequences, events });
        outline = merged;
        this.turnOutline.set(merged);
        return { page, outline: merged };
      };
      const first = await fetchPage({ afterSequence: newestLabeledTurn(outline) });
      if (!first) return;
      // Pages only move down: a prompt the backend could not read stays unlabelled instead of being asked for again.
      let below = Number.MAX_SAFE_INTEGER;
      let current = first.outline;
      for (let pages = 0; pages < TURN_OUTLINE_PAGES; pages += 1) {
        const before = newestUnlabeledTurn(current, below);
        if (!before) break;
        const next = await fetchPage({ beforeSequence: before });
        if (!next || !next.page.hasMore) break;
        current = next.outline;
        below = next.page.beforeSequence + 1;
      }
    })().catch((error: unknown) => {
      console.warn('[chat] turn outline failed', commandMessage(error));
    }).finally(() => {
      this.outlineLoad = null;
    });
    this.outlineLoad = work;
    return work;
  }

  /**
   * Fetches the full events of folded step rows, each the journal range
   * [firstSequence, sequence] it was built from, and merges them into the
   * projection (the desktop's `hydrateProcessGroup`). Resolves whether
   * anything merged.
   */
  async hydrate(ranges: readonly (readonly [number, number])[]): Promise<boolean> {
    const api = this.link?.api();
    if (!api) return false;
    const merged = [...ranges].sort((a, b) => a[0] - b[0]).reduce<[number, number][]>((out, [from, to]) => {
      const last = out[out.length - 1];
      if (last && from <= last[1] + 1) last[1] = Math.max(last[1], to);
      else out.push([from, to]);
      return out;
    }, []);
    const events: ConversationEvent[] = [];
    const epoch = this.epoch;
    for (const [from, to] of merged) {
      let cursor = from - 1;
      while (cursor < to && !this.stale(epoch)) {
        const page = await this.decryptedPage(api.replayEvents(this.conversationId, cursor, Math.min(DETAIL_PAGE, to - cursor), 'full'), 'full');
        let reached = false;
        for (const event of page.events) {
          if (event.sequence > cursor && event.sequence <= to) {
            events.push(event);
            cursor = event.sequence;
            reached = true;
          }
        }
        if (!reached || !page.hasMore) break;
      }
    }
    const current = this.state.get().runtime;
    if (!current || !events.length || this.stale(epoch)) return false;
    const next = hydrateConversationRuntimeEvents(current, events);
    if (next === current) return false;
    this.patch({ runtime: next });
    return true;
  }

  /**
   * Sends a prompt; a draft is created on the backend first. While the agent
   * works, or the backend waits out a usage limit, the message joins the
   * backend's follow-up queue instead and starts when the turn ends (the
   * desktop's `submitChat` / `queueWhileBusy`); a scheduled conversation
   * always queues. A prompt whose acknowledgement is lost is never resent:
   * it resolves `unknown` and `reconcile` settles it from the journal (the
   * desktop's `sendV2Prompt`); a queued one is settled by adding it again
   * under the same `itemId`, which the backend treats as the same message.
   */
  async send(text: string, options: SendOptions = {}): Promise<SendResult> {
    const link = this.link;
    const content = options.content ?? [];
    const skills = options.skills ?? [];
    const { sending, submission: pending } = this.state.get();
    if (pending?.phase === 'unknown') {
      // Not again until the journal settled the last one (the desktop's `executionUnknown`).
      this.patch({ error: t('runStatus.unknownHint') });
      return 'refused';
    }
    if (!link || (!text.trim() && !content.length && !skills.length) || sending || pending) return 'refused';
    const runtime = this.state.get().runtime;
    const busy = this.target.kind === 'conversation' && (runtime?.status === 'running' || runtime?.status === 'waitingPermission');
    const rateLimit = backendRateLimitState(runtime?.followUps);
    const scheduled = activeSchedule(this.state.get().schedule) !== undefined;
    const scheduleAt = scheduled ? undefined : options.scheduleAt;
    if (scheduleAt) {
      // A running conversation cannot be scheduled (API.md, `conversation.schedule`).
      if (busy) {
        this.patch({ error: t('schedule.busy') });
        return 'refused';
      }
      const capabilities = this.capabilities();
      if (!capabilities?.backendQueue || !capabilities.scheduledConversations) {
        this.patch({ error: t('sess.scheduleNeedsUpgrade') });
        return 'refused';
      }
    }
    const queue = scheduled || Boolean(scheduleAt) || busy || (this.target.kind === 'conversation' && rateLimit.waiting);
    // A backend before v2.2.0 does not report `backendQueue` at all.
    if (queue && !scheduled && !this.capabilities()?.backendQueue) {
      this.patch({ error: t('sess.queueNeedsUpgrade') });
      return 'refused';
    }
    this.patch({ sending: true, error: '' });
    let submission: PendingSubmission | null = null;
    try {
      const title = conversationTitleFrom(text);
      if (this.target.kind === 'draft') await this.createFromDraft(this.target, title);
      else if (title && this.deps.untitled?.(this.backendId, this.conversationId)) void this.giveTitle(this.conversationId, title);
      let extras: PromptContentRef[] = [];
      if (this.deps.promptExtras) {
        try {
          extras = await this.deps.promptExtras(this.backendId, this.conversationId);
        } catch (error) {
          throw new Error(t('sideChat.transcriptSyncFailed', { error: error instanceof Error ? error.message : String(error) }));
        }
      }
      const accepted = (): SendResult => {
        if (extras.length) this.deps.onPromptAccepted?.(this.backendId, this.conversationId, extras);
        return 'sent';
      };
      const request = (type: string, payload: Record<string, unknown>) => link.request(type, payload);
      let armed = false;
      if (scheduleAt) {
        this.patch({ schedule: await setConversationSchedule(request, this.conversationId, scheduleAt) });
        armed = true;
      }
      const fields = promptFields(text, { ...options, content: [...content, ...extras], skills });
      const base = { phase: 'sending' as const, conversationId: this.conversationId, text, content, skills };
      if (queue) {
        // A scheduled conversation refuses prompts and a running one takes
        // one turn at a time: the backend holds the message (the desktop's
        // `queueV2FollowUp`). The item id makes a resend after a lost answer harmless.
        const itemId = this.newItemId();
        const frame = followUpQueueFrame('add', this.conversationId, { ...fields, itemId });
        submission = { ...base, kind: 'queue', requestId: itemId, queuePayload: frame.payload };
        this.patch({ submission });
        let result: Record<string, unknown>;
        try {
          result = await link.request(frame.type, frame.payload, 30_000);
        } catch (error) {
          // A refused message leaves no empty schedule behind; one whose answer was lost may be held.
          if (armed && !(error instanceof ProtocolCommandError && error.state === 'unknown')) {
            await setConversationSchedule(request, this.conversationId, null).then(
              (schedule) => this.patch({ schedule }),
              () => undefined,
            );
          }
          throw error;
        }
        this.endSubmission(submission);
        this.receiptSent(typeof result.itemId === 'string' && result.itemId ? result.itemId : itemId, result.turnId, text, content);
        if (!scheduled && !scheduleAt && !busy && rateLimit.waiting && result.status !== 'started') {
          this.patch({ notice: {
            title: t('sess.sessionLimitQueued'),
            description: t('sess.sessionLimitQueuedHint', { reset: Number.isFinite(rateLimit.resumeAt) ? formatScheduleTime(new Date(rateLimit.resumeAt)) : '—' }),
          } });
        }
        return accepted();
      }
      // The command id is the turn's `clientRequestId` (TodeX_backend v2.rs):
      // after a lost acknowledgement the journal tells whether it ran.
      const requestId = this.newRequestId();
      submission = { ...base, kind: 'prompt', requestId };
      this.patch({ submission });
      const result = await link.request('conversation.prompt', { conversationId: this.conversationId, ...fields }, 30_000, requestId);
      this.endSubmission(submission);
      if (typeof result.turnId === 'string' && result.turnId) this.receiptSent(`turn:${result.turnId}`, result.turnId, text, content);
      return accepted();
    } catch (error) {
      if (submission && error instanceof ProtocolCommandError && error.state === 'unknown') {
        // Already bound to its turn by an event that arrived first: it ran.
        if (this.state.get().submission !== submission) return 'sent';
        this.markUnknown(submission, error);
        return 'unknown';
      }
      if (submission) this.endSubmission(submission);
      this.fail(error);
      // Never accepted (an unknown outcome before the message went out, such
      // as creating the conversation, is a failure too): the caller keeps the draft.
      return 'refused';
    } finally {
      this.patch({ sending: false });
    }
  }

  /**
   * Settles a send whose acknowledgement was lost (the desktop's
   * `reconcilePendingSubmission`): catches up with the journal, waits
   * `RECONCILE_SETTLE_MS` and catches up again. A `turn.started` or user
   * `message.created` carrying its `clientRequestId` binds it (delivered);
   * a complete catch-up without one means it never arrived, so the draft is
   * the composer's again (`sess.sendRestoredDraft`). A queued message is
   * added again under the same `itemId` instead. Runs after the loss, after
   * every (re)subscribe, and from the run-status card's "Review history".
   * Stays unknown while the journal cannot be read.
   */
  reconcile(): Promise<void> {
    if (this.reconciling) return this.reconciling;
    const submission = this.state.get().submission;
    if (submission?.phase !== 'unknown') return Promise.resolve();
    const work = (submission.kind === 'queue' ? this.resendQueued(submission) : this.reconcilePrompt(submission)).finally(() => {
      this.reconciling = null;
    });
    this.reconciling = work;
    return work;
  }

  /** The composer applied a settled send's outcome. */
  takeSettled(requestId: string): void {
    if (this.state.get().settled?.requestId === requestId) this.patch({ settled: null });
  }

  private async reconcilePrompt(submission: PendingSubmission): Promise<void> {
    const settled = () => this.state.get().submission !== submission;
    if (!await this.catchUp() || settled()) return;
    await (this.deps.wait ?? delay)(RECONCILE_SETTLE_MS);
    if (settled() || this.closed) return;
    if (!await this.catchUp() || settled()) return;
    this.settle(submission, false);
    this.patch({ error: t('sess.sendRestoredDraft') });
  }

  /** `conversation.queue.add` again under the same `itemId`: queued or started once, whichever answer it gets. */
  private async resendQueued(submission: PendingSubmission): Promise<void> {
    const link = this.link;
    if (!link || !submission.queuePayload || link.status.get().phase !== 'open') return;
    try {
      const result = await link.request('conversation.queue.add', submission.queuePayload, 30_000);
      if (this.state.get().submission !== submission) return;
      this.settle(submission, true);
      this.receiptSent(typeof result.itemId === 'string' && result.itemId ? result.itemId : submission.requestId, result.turnId, submission.text, submission.content);
      this.enqueue(() => this.refreshQueue());
    } catch (error) {
      if (this.state.get().submission !== submission) return;
      // Lost again: still unknown, the next reconnect or review tries again.
      if (error instanceof ProtocolCommandError && error.state === 'unknown') return;
      this.settle(submission, false);
      this.fail(error);
    }
  }

  /** Catches up with the journal on the session's queue; whether it reached the end. */
  private catchUp(): Promise<boolean> {
    return new Promise((resolve) => {
      this.enqueue(() => this.fillForward().then(resolve, () => resolve(false)));
    });
  }

  private markUnknown(submission: PendingSubmission, error: ProtocolCommandError): void {
    const unknown: PendingSubmission = { ...submission, phase: 'unknown' };
    if (this.closed) {
      // The chat closed meanwhile: the next one opened on the conversation settles it.
      unconfirmedSubmissions.set(submissionKey(this.backendId, unknown.conversationId), unknown);
      return;
    }
    this.patch({ submission: unknown, error: error.message });
    void this.reconcile();
  }

  /** The send went through normally: nothing to settle. */
  private endSubmission(submission: PendingSubmission): void {
    if (this.state.get().submission?.requestId === submission.requestId) this.patch({ submission: null });
  }

  /** An unconfirmed send is decided: `delivered` or not (its draft returns to the composer). */
  private settle(submission: PendingSubmission, delivered: boolean): void {
    if (this.state.get().submission?.requestId !== submission.requestId) return;
    unconfirmedSubmissions.delete(submissionKey(this.backendId, submission.conversationId));
    this.patch({ submission: null, ...(submission.phase === 'unknown' ? { settled: { requestId: submission.requestId, delivered } } : {}) });
  }

  /**
   * Events carrying the pending send's `clientRequestId` (its turn started,
   * or its user message was recorded) bind it: it was delivered (the
   * desktop's binding in `applyConversationEvents`).
   */
  private bindSubmission(events: readonly ConversationEvent[]): void {
    const submission = this.state.get().submission;
    if (!submission) return;
    for (const event of events) {
      const payload = event.payload;
      if (!payload || typeof payload !== 'object') continue;
      const requestId = 'clientRequestId' in payload ? payload.clientRequestId : 'requestId' in payload ? payload.requestId : undefined;
      if (requestId !== submission.requestId) continue;
      const type = canonicalConversationEventType(event);
      const userMessage = type === 'message.created' && 'role' in payload && payload.role === 'user';
      if (type === 'turn.started' || userMessage) {
        this.settle(submission, true);
        return;
      }
    }
  }

  /**
   * Removes one queued message, clears the queue, pauses it or resumes
   * sending (the desktop's `editFollowUpQueue`); the returned snapshot
   * replaces the runtime's. False when the backend refused.
   */
  async editQueue(edit: QueueEdit, itemId?: string): Promise<boolean> {
    const link = this.link;
    if (!link || !this.conversationId) return false;
    try {
      const frame = followUpQueueFrame(edit, this.conversationId, itemId ? { itemId } : {});
      const result = await link.request(frame.type, frame.payload);
      this.adoptFollowUps(result.queue);
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  /**
   * Sends the latest user message again with its saved settings
   * (`conversation.retry`, the desktop's `/retry`). An end-to-end encrypted
   * backend cannot read the original back, so the request the message
   * carries (`retryRequest`, only in full detail) goes with it, or for older
   * messages the text this device decrypted. Then catches up with the journal.
   */
  async retry(): Promise<boolean> {
    const link = this.link;
    const runtime = this.state.get().runtime;
    if (!link || !runtime || !this.conversationId) return false;
    if (!this.capabilities()?.controlActions?.includes('retry')) {
      this.patch({ error: t('sess.operationUnsupported') });
      return false;
    }
    // Leaving the chat drops a retry still reading its message back: that
    // page comes back empty, which must not read as "no retryRequest" and
    // send the bare prompt (a backend holding the message's content refuses
    // that with CONFLICT).
    const epoch = this.epoch;
    try {
      let fields: Record<string, unknown> = {};
      if (this.deps.encrypted?.(this.backendId)) {
        const sequence = historyRetrySequence(runtime.timeline);
        const api = link.api();
        let request: ReturnType<typeof historyRetryRequest> = null;
        if (sequence !== null && api) {
          const page = await this.decryptedPage(api.replayEvents(this.conversationId, sequence - 1, 1, 'full'), 'full');
          if (this.stale(epoch)) return false;
          const message = page.events.find((event) => event.sequence === sequence);
          if (!message) {
            this.patch({ error: t('history.retryReadFailed') });
            return false;
          }
          // Messages written before `retryRequest` existed retry with the text this device decrypted.
          request = historyRetryRequest(message.payload);
        }
        const prompt = request ? null : historyRetryPrompt(runtime.timeline);
        if (!request && prompt === null) {
          this.patch({ error: t('history.retryNeedsPrompt') });
          return false;
        }
        fields = request ? { text: request.text, content: request.content } : { prompt };
      }
      if (this.stale(epoch)) return false;
      await link.request('conversation.retry', { conversationId: this.conversationId, ...fields });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    } finally {
      this.enqueue(() => this.fillForward());
    }
  }

  /**
   * Stops the background tasks the agent still waits on after its turn
   * (`conversation.backgroundTasks.stop`, the desktop's `stopBackgroundTasks`);
   * when nothing was running any more, catches up with the journal so the
   * view stops waiting.
   */
  async stopBackgroundTasks(): Promise<boolean> {
    const link = this.link;
    if (!link || !this.conversationId) return false;
    try {
      const result = await link.request(CONVERSATION_BACKGROUND_TASKS_STOP, { conversationId: this.conversationId });
      if (!Array.isArray(result.stoppedTaskIds) || result.stoppedTaskIds.length === 0) this.enqueue(() => this.fillForward());
      return true;
    } catch (error) {
      this.patch({ error: `${t('sess.backgroundStopFailed')}: ${commandMessage(error)}` });
      return false;
    }
  }

  /**
   * Settles an editor request the composer was offered (the desktop's
   * `handlePluginDraft`): returns the text to put in the composer when
   * `replace` and the request is still the runtime's current one, else null.
   */
  settleEditorRequest(request: ExtensionEditorRequest, replace: boolean): string | null {
    const offered = this.state.get().editorRequest;
    if (offered?.eventId !== request.eventId || offered.runtimeId !== request.runtimeId) return null;
    this.patch({ editorRequest: null });
    return replace && editorRequestCurrent(offered, this.state.get().runtime) ? offered.text : null;
  }

  /**
   * Stops the Pi background run and keeps the history
   * (`conversation.runtime.stop`, the desktop's `stopProviderRuntime`, for
   * backends whose agent reports `runtimeStop`), then catches up with the
   * journal, which reports the stop.
   */
  async stopRuntime(): Promise<boolean> {
    const link = this.link;
    if (!link || !this.conversationId || this.state.get().stoppingRuntime) return false;
    this.patch({ stoppingRuntime: true });
    try {
      await link.request(CONVERSATION_RUNTIME_STOP, { conversationId: this.conversationId });
      return true;
    } catch (error) {
      this.patch({ error: `${t('sess.piStopFailed')}: ${commandMessage(error)}` });
      return false;
    } finally {
      this.patch({ stoppingRuntime: false });
      this.enqueue(() => this.fillForward());
    }
  }

  /**
   * Sets, pauses, resumes or clears the goal the agent pursues on its own
   * across turns (`conversation.goal`, the desktop's `sendConversationGoal`);
   * the bar follows the next `goal.updated`.
   */
  async goal(action: GoalAction, objective = ''): Promise<boolean> {
    const link = this.link;
    if (!link || !this.conversationId || this.state.get().readOnly) return false;
    if (!this.capabilities()?.controlActions?.includes('goal')) {
      this.patch({ error: t('sess.goalUnsupported') });
      return false;
    }
    try {
      await link.request('conversation.goal', { conversationId: this.conversationId, action, ...(action === 'set' ? { objective } : {}) }, 45_000);
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  /**
   * Compacts the agent's context (`conversation.compact`, the desktop's
   * `/compact` for agents with the `compact` control action), with optional
   * instructions for the summary where the agent takes them. Refused while a
   * turn runs or a message is being sent, and for a private conversation
   * except Pi's. Then catches up with the journal, as the desktop does.
   */
  async compact(instructions: string, ephemeral: boolean): Promise<boolean> {
    const link = this.link;
    const capabilities = this.capabilities();
    const { runtime, sending, submission } = this.state.get();
    if (!link || !this.conversationId) return false;
    const refused = ephemeral && this.target.provider !== 'pi' ? t('private.compactRefused')
      : !capabilities?.controlActions?.includes('compact') ? t('sess.operationUnsupported')
        : sending || submission || runtime?.status === 'running' || runtime?.status === 'waitingPermission' ? t('sess.compactWait')
          : instructions && capabilities.compactInstructions !== true ? t('sess.compactNoInstructions')
            : '';
    if (refused) {
      this.patch({ error: refused });
      return false;
    }
    try {
      await link.request('conversation.compact', { conversationId: this.conversationId, ...(instructions ? { instructions } : {}) });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    } finally {
      this.enqueue(() => this.fillForward());
    }
  }

  /**
   * Resumes the agent session (`conversation.resume`, the desktop's `/resume`
   * for agents with the `resume` control action), then catches up with the
   * journal as the desktop does.
   */
  async resume(): Promise<boolean> {
    const link = this.link;
    if (!link || !this.conversationId) return false;
    if (!this.capabilities()?.controlActions?.includes('resume')) {
      this.patch({ error: t('sess.resumeNeedsMessage') });
      return false;
    }
    try {
      await link.request('conversation.resume', { conversationId: this.conversationId });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    } finally {
      this.enqueue(() => this.fillForward());
    }
  }

  /** A draft's agent can change until its conversation is created (the desktop's `canSwitchConversationAgent`). */
  switchDraftProvider(provider: ProviderKind): boolean {
    if (this.target.kind !== 'draft' || this.state.get().sending) return false;
    this.target = { ...this.target, provider };
    return true;
  }

  /** The conversation's schedule as its manifest reports it (the list refreshes it; no event announces a change). */
  syncSchedule(schedule: ConversationSchedule | null | undefined): void {
    const next = schedule ?? null;
    const current = this.state.get().schedule;
    if (current?.at === next?.at && current?.interrupted === next?.interrupted) return;
    this.patch({ schedule: next });
  }

  /** Sets a new time (also re-arming an interrupted schedule) or cancels it (`null`); false when the backend refused. */
  async reschedule(at: Date | null): Promise<boolean> {
    const link = this.link;
    if (!link || !this.conversationId) return false;
    try {
      const schedule = await setConversationSchedule((type, payload) => link.request(type, payload), this.conversationId, at);
      this.patch({ schedule });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  /** Sends the held messages now and ends the schedule (`conversation.queue.resume`, the desktop's "Send now"). */
  async sendScheduledNow(): Promise<boolean> {
    const link = this.link;
    if (!link || !this.conversationId) return false;
    try {
      const frame = followUpQueueFrame('resume', this.conversationId);
      await link.request(frame.type, frame.payload);
      this.patch({ schedule: null });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }

  /** Stops the running turn (first-party clients always name it). */
  async stop(): Promise<void> {
    const link = this.link;
    if (!link || !this.conversationId || this.state.get().stopping) return;
    this.patch({ stopping: true });
    try {
      let turnId = this.state.get().runtime?.activeTurnId ?? '';
      if (!turnId && this.target.kind === 'conversation') {
        const resolved = await this.resolveTurn();
        turnId = this.state.get().runtime?.activeTurnId || resolved;
      }
      if (turnId) {
        await link.request('conversation.cancel', { conversationId: this.conversationId, turnId });
        return;
      }
      const { sending, submission, runtime, opening } = this.state.get();
      const active = sending
        || submission?.phase === 'sending'
        || runtime?.status === 'running'
        || runtime?.status === 'waitingPermission'
        || (this.target.kind === 'conversation' && (!runtime || opening));
      if (active) await link.request('conversation.cancel', { conversationId: this.conversationId });
    } catch (error) {
      this.fail(error);
    } finally {
      if (!this.closed) this.patch({ stopping: false });
    }
  }

  /**
   * Answers a permission request; question and form answers carry `data`
   * (`@todex/protocol/permissionForm`). Like the desktop's
   * `sendApprovalResponse`, it then catches up with the journal, so a
   * missed `permission.resolved` cannot leave the card standing.
   */
  async respond(permission: RuntimePermission, selection: boolean | PermissionOption, data?: Record<string, unknown>): Promise<boolean> {
    const link = this.link;
    if (!link) return false;
    // Not while a send is unconfirmed (the desktop's `executionUnknown` gate in `ChatPanel`).
    if (this.state.get().submission?.phase === 'unknown') {
      this.patch({ error: t('runStatus.unknownHint') });
      return false;
    }
    try {
      await link.request('conversation.permission.respond', {
        conversationId: this.conversationId,
        permissionId: permission.id,
        decision: permissionDecision(selection, data),
      });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    } finally {
      this.enqueue(() => this.fillForward());
    }
  }

  clearError(): void {
    this.patch({ error: '' });
  }

  clearNotice(): void {
    this.patch({ notice: null });
  }

  dismissRegionBlock(): void {
    this.patch({ regionBlock: null });
  }

  /** A command failed: a region block is explained on its own (the desktop's `claudeRegionError` checks), anything else is the error. */
  private fail(error: unknown): void {
    const block = claudeRegionError(error);
    this.patch(block ? { regionBlock: block } : { error: commandMessage(error) });
  }

  /**
   * Titles a conversation created without one (the desktop sets a generic
   * title from the next message it sends). It does not hold up the message;
   * a failure only leaves it untitled.
   */
  private async giveTitle(conversationId: string, title: string): Promise<void> {
    const api = this.link?.api();
    if (!api) return;
    try {
      const manifest = await api.updateConversation(conversationId, { title });
      this.deps.onTitled?.(this.backendId, manifest, title);
    } catch (error) {
      console.warn('[chat] could not title the conversation', commandMessage(error));
    }
  }

  private async createFromDraft(draft: Extract<ChatTarget, { kind: 'draft' }>, title: string): Promise<void> {
    const api = this.link?.api();
    if (!api) throw new Error(t('history.notConnected'));
    // Titled by its first message, as the desktop's `materializeV2Conversation`.
    const titled = title ? { title } : {};
    const manifest = await api.createConversation(draft.scratch
      ? { provider: draft.provider, scratchWorkspace: true, ...titled }
      : { provider: draft.provider, workspace: draft.workspacePath, ...titled });
    this.target = { kind: 'conversation', conversationId: manifest.id, workspaceId: draft.workspaceId, lastSequence: manifest.lastSequence, running: false, readOnly: false, provider: draft.provider };
    this.floor = 0;
    this.patch({ conversationId: manifest.id, runtime: createConversationRuntime(manifest.id, draft.workspaceId) });
    this.deps.onCreated(this.backendId, manifest, title);
    await this.subscribe();
  }

  private async openTail(target: Extract<ChatTarget, { kind: 'conversation' }>): Promise<void> {
    const epoch = this.epoch;
    if (!this.cacheChecked) {
      this.cacheChecked = true;
      if (!this.openFromMemory(target)) {
        await this.openFromCache(target, epoch);
      }
    }
    const api = this.link?.api();
    // Not connected yet (the link's onOpen opens it), or closed meanwhile.
    if (!api || this.stale(epoch)) return;
    const openAt = performance.now();
    // Read before the catch-up clears it, for the probe's label.
    const afterMemory = this.fromMemory;
    const afterCache = this.fromCache !== null;
    // Start checkpoint fetch alongside history instead of waiting for subscribe.
    void this.loadCheckpoints();
    try {
      if (afterMemory) {
        this.fromMemory = false;
        const current = this.state.get().runtime;
        if (current && target.lastSequence - current.appliedSequence > FORWARD_PAGE) {
          await this.catchUpSummaryRange(api, current.appliedSequence, epoch);
        }
      } else if (this.fromCache && await this.catchUpFromCache(api, epoch)) {
        // The cached tail is the journal's: what came after it is in.
      } else if (target.lastSequence > 0) {
        const page = await this.decryptedPage(api.replayEventsBefore(target.conversationId, target.lastSequence, OPEN_PAGE, 'summary'), 'summary', { start: true });
        const last = page.events[page.events.length - 1];
        if (this.stale(epoch)) return;
        if (last && last.sequence !== target.lastSequence && page.events[0]?.sequence === 1) {
          // A backend without reverse paging answered a forward page: project from 0.
          this.seed(0);
          this.ingest(page.events);
        } else {
          // The window opens on whole turns: show the newest page immediately when
          // a long turn starts earlier, then page back to its prompt in parallel
          // with subscribe so live events and first rows do not wait on extra round trips.
          const first = page.events[0]?.sequence ?? 1;
          const moreBefore = page.hasMore && first > 1;
          if (!hasUserMessage(page.events) && moreBefore) {
            const floor = turnStartFloor(page.events, first - 1);
            const skipped = page.events.filter((event) => event.sequence <= floor);
            const shown = page.events.filter((event) => event.sequence > floor);
            const hasTerminalInShown = shown.some((event) => {
              const type = canonicalConversationEventType(event);
              return type === 'turn.completed' || type === 'turn.failed' || type === 'turn.cancelled' || type === 'turn.interrupted';
            });
            this.seed(floor);
            this.ingest(shown);
            this.patch({ opening: false });
            void this.pageEarlier(() => this.pageBack(floor, skipped), { adoptOpenTurn: !hasTerminalInShown });
          } else {
            const start = turnStartFloor(page.events, moreBefore ? first - 1 : 0);
            this.seed(start);
            this.ingest(page.events.filter((event) => event.sequence > start));
          }
        }
      } else {
        this.seed(0);
      }
      if (this.stale(epoch)) return;
      // Only mark opened after history is seeded: a failed initial fetch lets
      // the next link `onOpen` retry instead of leaving a blank screen.
      this.opened = true;
      perfMark(`chat history ${afterMemory ? 'from memory' : afterCache ? 'after cache' : 'from journal'}`, openAt);
      await this.subscribe(false);
      perfMark('chat subscribed', openAt);
      void this.reconcile();
      if (target.running) void this.resolveTurn();
    } catch (error) {
      if (!this.stale(epoch)) this.patch({ error: commandMessage(error) });
    } finally {
      if (!this.stale(epoch)) this.patch({ opening: false });
    }
  }

  /**
   * Restores a recently closed conversation's decrypted runtime from pure memory
   * so switching between conversations shows rows immediately with zero disk read
   * or decryption. Skipped for private conversations or when the journal moved
   * past the reopen gap or rolled back below the cached sequence.
   */
  private openFromMemory(target: Extract<ChatTarget, { kind: 'conversation' }>): boolean {
    if (this.state.get().runtime || this.deps.isPrivate?.(this.backendId, target.conversationId) === true) return false;
    const hit = this.deps.runtimeCache?.get(this.backendId, target.conversationId);
    if (!hit || hit.runtime.appliedSequence <= 0) return false;
    if (target.lastSequence > 0 && (hit.runtime.appliedSequence > target.lastSequence || target.lastSequence - hit.runtime.appliedSequence > HISTORY_CACHE_REOPEN_GAP)) {
      return false;
    }
    this.floor = hit.floor;
    this.fromMemory = true;
    this.patch({ runtime: hit.runtime, hasEarlier: hit.hasEarlier, opening: false });
    if (this.buffered.length) {
      const buffered = this.buffered.filter(({ event }) => event.sequence > this.floor);
      this.buffered = [];
      const replayed = buffered.filter((entry) => !entry.live).map((entry) => entry.event);
      const live = buffered.filter((entry) => entry.live).map((entry) => entry.event);
      if (replayed.length) this.ingest(replayed, false);
      if (live.length) this.ingest(live, true);
    }
    return true;
  }

  /** Catches up a multi-page forward gap at `summary` detail so reopen does not pull full frames for intermediate history. */
  private async catchUpSummaryRange(api: NonNullable<ReturnType<LinkHandle['api']>>, afterSequence: number, epoch: number): Promise<void> {
    let cursor = afterSequence;
    while (!this.stale(epoch)) {
      const page = await this.decryptedPage(api.replayEvents(this.conversationId, cursor, FORWARD_PAGE, 'summary'), 'summary', { start: false });
      if (this.stale(epoch)) return;
      const fresh = page.events.filter((event) => event.sequence > cursor);
      if (!fresh.length) break;
      this.ingest(fresh);
      cursor = fresh[fresh.length - 1].sequence;
      if (!page.hasMore) break;
    }
  }

  /**
   * Shows the cached tail at once (decrypted here; keys come from the cached
   * wraps, so this works offline), on whole turns like the journal's window.
   * Skipped when the journal is far ahead of it.
   *
   * The tail holds up to 300 events; decrypting and projecting them in one go
   * held the JS thread for about 340 ms on the iOS simulator. So the newest
   * `OPEN_PAGE` events (what a journal open fetches first) are decrypted in
   * slices and shown, and the rest of the tail then joins below them the way
   * "load earlier" does, ending on the same window as a single pass — without
   * holding up online catch-up or subscribe.
   */
  private async openFromCache(target: Extract<ChatTarget, { kind: 'conversation' }>, epoch: number): Promise<void> {
    const cache = this.deps.cache;
    if (!cache || target.lastSequence <= 0) return;
    const readAt = performance.now();
    const tail = await cache.read(this.backendId, target.conversationId);
    perfMark(`chat cache read ${tail?.events.length ?? 0}`, readAt);
    const newest = tail?.events[tail.events.length - 1];
    if (!tail || !newest || this.stale(epoch) || this.state.get().runtime) return;
    const sequence = typeof newest.sequence === 'number' ? newest.sequence : 0;
    if (!sequence || typeof newest.eventId !== 'string' || target.lastSequence - sequence > HISTORY_CACHE_REOPEN_GAP) return;
    try {
      const frames = parseFrames(tail.frames);
      const split = Math.max(0, tail.events.length - OPEN_PAGE);
      const decryptAt = performance.now();
      const recent = await this.openSliced(tail.events.slice(split), frames, 'summary', epoch);
      perfMark(`chat cache ${tail.events.length - split} decrypted`, decryptAt);
      if (!recent?.length || this.stale(epoch) || this.state.get().runtime) return;
      const projectAt = performance.now();
      const floor = turnStartFloor(recent, (recent[0]?.sequence ?? 1) - 1);
      this.seed(floor);
      this.ingest(recent.filter((event) => event.sequence > floor));
      perfMark('chat cache projected', projectAt);
      // A turn longer than the cached tail starts below it: once online, the
      // window pages back to its prompt as a journal open does.
      const wholeTurn = hasUserMessage(recent);
      this.fromCache = { sequence, eventId: newest.eventId, wholeTurn };
      this.patch({ opening: false });
      if (split > 0) {
        const token = ++this.cachePrependToken;
        const work = this.prependCachedOlder(tail.events.slice(0, split), recent.filter((event) => event.sequence <= floor), frames, epoch, token)
          .finally(() => { if (this.earlierLoad === work) this.earlierLoad = null; });
        this.earlierLoad = work;
      }
    } catch {
      // Keys unreachable offline, or a damaged entry: the journal opens it.
    }
  }

  /**
   * The cached tail's older part, below the window `openFromCache` showed
   * (`skipped`: the shown page's events under its floor): decrypted after the
   * first rows had their turn, and prepended from its oldest prompt's turn, as
   * a single pass over the whole tail would have started the window. Holds
   * "load earlier" meanwhile, which would page the same range in again.
   */
  private async prependCachedOlder(
    older: readonly HistoryWireEvent[],
    skipped: readonly ConversationEvent[],
    frames: HistoryFrames,
    epoch: number,
    token: number,
  ): Promise<void> {
    this.patch({ loadingEarlier: true });
    try {
      await (this.deps.yieldTurn ?? yieldTurn)();
      if (this.stale(epoch) || token !== this.cachePrependToken) return;
      const decryptAt = performance.now();
      const opened = await this.openSliced(older, frames, 'summary', epoch);
      perfMark(`chat cache ${older.length} older decrypted`, decryptAt);
      if (!opened || this.stale(epoch) || token !== this.cachePrependToken) return;
      const below = [...opened, ...skipped];
      const current = this.state.get().runtime;
      if (!current || !hasUserMessage(below)) return;
      const start = turnStartFloor(below, (below[0]?.sequence ?? 1) - 1);
      this.floor = start;
      if (this.fromCache) this.fromCache = { ...this.fromCache, wholeTurn: true };
      this.patch({ runtime: prependConversationRuntimeEvents(current, below.filter((event) => event.sequence > start)), hasEarlier: start > 0 });
    } finally {
      if (!this.stale(epoch) && token === this.cachePrependToken) this.patch({ loadingEarlier: false });
    }
  }

  /**
   * The journal must still hold the cached tail's newest event at its
   * sequence (docs/history-encryption.md); then only what follows it is
   * fetched. Otherwise the cache is dropped and the window opens from the
   * journal. Resolves whether the cached tail stands.
   */
  private async catchUpFromCache(api: NonNullable<ReturnType<LinkHandle['api']>>, epoch: number): Promise<boolean> {
    const cached = this.fromCache;
    if (!cached) return false;
    const page = await this.decryptedPage(api.replayEvents(this.conversationId, cached.sequence - 1, FORWARD_PAGE, 'summary'), 'summary', { start: false });
    // Closed meanwhile: the page was dropped unread, which says nothing about the cache.
    if (this.stale(epoch)) return true;
    const first = page.events[0];
    if (!first || first.sequence !== cached.sequence || first.eventId !== cached.eventId) {
      this.fromCache = null;
      this.cachePrependToken += 1;
      await this.deps.cache?.discard(this.backendId, this.conversationId);
      return false;
    }
    if (this.stale(epoch)) return true;
    const rest = page.events.slice(1);
    if (rest.length) this.ingest(rest);
    if (page.hasMore) {
      const lastSeq = rest[rest.length - 1]?.sequence ?? cached.sequence;
      await this.catchUpSummaryRange(api, lastSeq, epoch);
      if (this.stale(epoch)) return true;
    }
    const pendingPrepend = this.earlierLoad;
    const stillIncomplete = () => !(this.fromCache?.wholeTurn ?? cached.wholeTurn);
    if (stillIncomplete()) {
      this.enqueue(async () => {
        if (pendingPrepend) await pendingPrepend;
        if (this.stale(epoch) || !stillIncomplete()) return;
        this.fromCache = null;
        await this.loadEarlier();
      });
    } else {
      this.fromCache = null;
    }
    return true;
  }

  /** Starts the projection right above `floor`; buffered live events above it join. */
  private seed(floor: number): void {
    this.floor = floor;
    this.patch({ runtime: createConversationRuntime(this.conversationId, this.target.workspaceId, floor), hasEarlier: floor > 0 });
    const buffered = this.buffered.filter(({ event }) => event.sequence > floor);
    this.buffered = [];
    const replayed = buffered.filter((entry) => !entry.live).map((entry) => entry.event);
    const live = buffered.filter((entry) => entry.live).map((entry) => entry.event);
    if (replayed.length) this.ingest(replayed, false);
    if (live.length) this.ingest(live, true);
  }

  private async subscribe(fetchCheckpoints = true): Promise<void> {
    const runtime = this.state.get().runtime;
    const link = this.link;
    if (!runtime || !link || this.closed) return;
    try {
      const result = await link.request('conversation.subscribe', {
        conversationId: this.conversationId,
        afterSequence: runtime.appliedSequence,
        limit: FORWARD_PAGE,
        backfillLimit: FORWARD_PAGE,
        detail: 'full',
        historyEncryption: HISTORY_ENCRYPTION_CAPABILITY,
      });
      // The backfill stopped short of the journal's end: page the rest over HTTP.
      if (result.hasMore === true) this.enqueue(() => this.fillForward());
      this.enqueue(() => this.refreshQueue());
      // Off the queue, like the desktop's load when a conversation becomes active.
      if (fetchCheckpoints) void this.loadCheckpoints();
      const control = parseSubscribeControlState(result);
      // Off the queue: live events must not wait for the reads.
      if (control) {
        void this.adoptControlState(control).catch(() => {
          // Unreadable now (offline, keys missing): the window shows what it
          // holds, and the next subscribe reports them again.
        });
      }
    } catch (error) {
      this.patch({ error: commandMessage(error) });
    }
  }

  /**
   * The window opens at the newest turn, so a dialog still waiting below it
   * (an agent call's or a session-scoped one outlives its turn) and the
   * current goal were missing. The backend names them on subscribe (TodeX_backend
   * docs/API.md); this reads back the ones below the window, after the first
   * rows, and adopts only those two (`adoptConversationRuntimeControlEvents`).
   * Dialogs the backend cannot answer any more (a fork's copy, an abandoned
   * request) stay out.
   */
  private async adoptControlState(control: SubscribeControlState): Promise<void> {
    const api = this.link?.api();
    const runtime = this.state.get().runtime;
    if (!api || !runtime || this.closed) return;
    const epoch = this.epoch;
    const held = new Set(runtime.pendingPermissions.map((permission) => permission.id));
    const reads: { sequence: number; detail: Detail }[] = control.pendingPermissions
      .filter((permission) => permission.answerable && !held.has(permission.permissionId) && !this.resolvedPermissions.has(permission.permissionId))
      .flatMap((permission) => (permission.sequence !== undefined && permission.sequence <= this.floor ? [permission.sequence] : []))
      .slice(-CONTROL_READS)
      // The backend keeps dialogs whole at summary detail; a goal may be folded there.
      .map((sequence) => ({ sequence, detail: 'summary' as const }));
    const goal = control.goalSequence;
    if (goal !== undefined && goal <= this.floor && !this.sawGoalUpdate && runtime.goal === null) reads.push({ sequence: goal, detail: 'full' });
    if (!reads.length) return;
    const results = await Promise.all(reads.map(async (read) => {
      const page = await this.decryptedPage(api.replayEvents(this.conversationId, read.sequence - 1, 1, read.detail), read.detail);
      return page.events.find((item) => item.sequence === read.sequence) ?? null;
    }));
    if (this.stale(epoch)) return;
    const events = results.filter((event): event is ConversationEvent => event !== null);
    // Answered, or the window's goal changed, while they were read.
    const current = this.state.get().runtime;
    const fresh = events.filter((event) => (canonicalConversationEventType(event) === 'goal.updated'
      ? !this.sawGoalUpdate
      : !this.resolvedPermissions.has(permissionIdOf(event))));
    if (!current || !fresh.length) return;
    const next = adoptConversationRuntimeControlEvents(current, fresh);
    if (next !== current) this.patch({ runtime: next });
  }

  /**
   * Reads the backend's follow-up queue into the runtime (the desktop's
   * `refreshFollowUpQueue`): the loaded window may not hold its latest
   * `followups.updated`, so it is asked for after every (re)subscribe.
   */
  private async refreshQueue(): Promise<void> {
    const link = this.link;
    if (!link || !this.conversationId || this.closed || !this.capabilities()?.backendQueue) return;
    try {
      const frame = followUpQueueFrame('list', this.conversationId);
      const result = await link.request(frame.type, frame.payload);
      this.adoptFollowUps(result.queue);
    } catch (error) {
      this.patch({ error: commandMessage(error) });
    }
  }

  /** A queue snapshot a command returned replaces the runtime's (the desktop's `adoptFollowUpQueue`). */
  adoptFollowUps(snapshot: unknown): void {
    const runtime = this.state.get().runtime;
    if (runtime) this.patch({ runtime: { ...runtime, followUps: parseFollowUpQueue(snapshot) } });
  }

  /** Decrypts a frame's live/backfill events and applies them in order, yielding on large batches. */
  private async applyLive(items: readonly LiveEvent[]): Promise<void> {
    const epoch = this.epoch;
    if (!items.length || this.stale(epoch)) return;
    try {
      // Only capture a contiguous non-framed prefix so a framed event never leaves a sequence hole in the tail cache.
      const cacheable: Record<string, unknown>[] = [];
      for (const item of items) {
        if (referencesFrames(item.payload)) break;
        cacheable.push(item.payload);
      }
      if (cacheable.length) this.deps.cache?.capture(this.backendId, this.conversationId, cacheable, undefined);
      const decryptor = await this.deps.decryptor(this.backendId);
      if (this.stale(epoch)) return;
      const yieldTurnNow = this.deps.yieldTurn ?? yieldTurn;
      // Prefetch all unframed keys in one round trip when a backfill batch arrives.
      const unframedPayloads = items.filter((item) => !item.frames).map((item) => item.payload);
      if (unframedPayloads.length > 1 && historyEventsNeedDecryption(unframedPayloads)) {
        await decryptor.prefetchKeys(unframedPayloads, { detail: 'full', conversationId: this.conversationId });
        if (this.stale(epoch)) return;
      }
      const decrypted: { event: ConversationEvent; live: boolean }[] = [];
      let sliceAt = performance.now();
      let index = 0;
      while (index < items.length) {
        if (index > 0 && performance.now() - sliceAt >= DECRYPT_SLICE_MS) {
          await yieldTurnNow();
          if (this.stale(epoch)) return;
          sliceAt = performance.now();
        }
        const current = items[index];
        if (!current.frames) {
          const end = Math.min(items.length, index + DECRYPT_SLICE);
          let runEnd = index;
          while (runEnd < end && !items[runEnd].frames) runEnd += 1;
          const run = items.slice(index, runEnd);
          const opened = await decryptor.decryptEvents(run.map((entry) => entry.payload), { detail: 'full', conversationId: this.conversationId });
          if (this.stale(epoch)) return;
          for (let offset = 0; offset < opened.length; offset += 1) {
            const normalized = normalizeConversationEvent(opened[offset]);
            if (normalized) decrypted.push({ event: normalized, live: run[offset].live });
          }
          index = runEnd;
        } else {
          const [opened] = await decryptor.decryptEvents([current.payload], { frames: parseFrames(current.frames), detail: 'full', conversationId: this.conversationId });
          if (this.stale(epoch)) return;
          const normalized = normalizeConversationEvent(opened);
          if (normalized) decrypted.push({ event: normalized, live: current.live });
          index += 1;
        }
      }
      if (!decrypted.length || this.stale(epoch)) return;
      let batch: ConversationEvent[] = [];
      let batchLive = decrypted[0].live;
      for (const entry of decrypted) {
        if (batch.length && entry.live !== batchLive) {
          this.ingest(batch, batchLive);
          batch = [];
        }
        batchLive = entry.live;
        batch.push(entry.event);
      }
      if (batch.length) this.ingest(batch, batchLive);
    } catch {
      if (this.stale(epoch)) return;
      // An event could not be opened now (keys unreachable): fetch the batch
      // again from the journal instead of losing it.
      await this.fillForward();
    }
  }

  /** Applies events in sequence order; a gap is filled forward over HTTP. */
  private ingest(events: readonly ConversationEvent[], live = false): void {
    let checkpointsMoved = false;
    for (const event of events) {
      const type = canonicalConversationEventType(event);
      if (type === 'permission.resolved') this.resolvedPermissions.add(permissionIdOf(event));
      else if (type === 'goal.updated') this.sawGoalUpdate = true;
      else if (isCheckpointEvent(event.type) || isCheckpointEvent(type)) checkpointsMoved = true;
    }
    // A new checkpoint (or a rollback) changes which replies can roll back (the desktop's event check).
    if (live && checkpointsMoved) void this.loadCheckpoints();
    this.receiptEvents(events);
    this.bindSubmission(events);
    const runtime = this.state.get().runtime;
    if (!runtime) {
      for (const event of events) this.buffered.push({ event, live });
      return;
    }
    const update = applyConversationRuntimeEvents(runtime, events);
    if (update.state !== runtime) this.patch({ runtime: update.state });
    this.applyExtensionEffects(update.state, update.appliedEvents);
    this.notifyPlanHandoffs(update.appliedEvents, live);
    if (live) this.notifyRegionBlocks(events);
    if (update.missingSequences.length && !this.filling && update.state.appliedSequence !== this.stalledAt) {
      this.enqueue(() => this.fillForward());
    }
  }

  /**
   * Withdraws an offered editor request the runtime replaced or stopped, then
   * runs the effects of the applied live `extension.ui` events (the desktop's
   * `runtimeUpdateRef`): notices go to `onExtensionNotice`, an editor request
   * is offered to the composer.
   */
  private applyExtensionEffects(state: ConversationRuntime, applied: readonly ConversationEvent[]): void {
    const offered = this.state.get().editorRequest;
    if (offered && !editorRequestCurrent(offered, state)) this.patch({ editorRequest: null });
    for (const event of applied) {
      const effect = this.extensionEffects.consume(event, state);
      if (effect?.kind === 'notice') this.deps.onExtensionNotice?.(this.backendId, this.conversationId, effect.notice);
      else if (effect?.kind === 'editor') this.patch({ editorRequest: effect.request });
    }
  }

  /**
   * A live turn that failed on Claude Code's region preflight explains why,
   * once per turn (the desktop's `turn.failed` check in `useTodeXSession`);
   * history replays only show the failed row.
   */
  private notifyRegionBlocks(events: readonly ConversationEvent[]): void {
    for (const event of events) {
      if (canonicalConversationEventType(event) !== 'turn.failed') continue;
      const block = claudeRegionError(event.payload);
      if (!block) continue;
      const turnId = event.payload && typeof event.payload === 'object' && 'turnId' in event.payload && typeof event.payload.turnId === 'string' ? event.payload.turnId : '';
      const key = turnId || String(event.sequence);
      if (this.regionBlockedTurns.has(key)) continue;
      this.regionBlockedTurns.add(key);
      this.patch({ regionBlock: block });
    }
  }

  private notifyPlanHandoffs(events: readonly ConversationEvent[], live: boolean): void {
    const { onPlanHandoff, onPlanReentered, onTurnCompleted } = this.deps;
    if (!onPlanHandoff && !onPlanReentered && !onTurnCompleted) return;
    for (const event of events) {
      const data = event.payload && typeof event.payload === 'object' && !Array.isArray(event.payload)
        ? event.payload as Record<string, unknown>
        : null;
      if (!data) continue;
      const type = canonicalConversationEventType(event);
      const turnId = typeof data.turnId === 'string' ? data.turnId : '';
      if (type === 'provider.event') {
        if (data.providerMethod === 'plan_handoff') {
          const metadata = data.metadata && typeof data.metadata === 'object' && !Array.isArray(data.metadata)
            ? data.metadata as Record<string, unknown>
            : null;
          if (turnId && metadata?.applied === 'next_turn') {
            this.deferredSmartHandoffs.add(turnId);
            if (this.deferredSmartHandoffs.size > 256) {
              const oldest = this.deferredSmartHandoffs.values().next().value;
              if (oldest !== undefined) this.deferredSmartHandoffs.delete(oldest);
            }
          }
          onPlanHandoff?.(this.backendId, this.conversationId, event.sequence, live);
        } else if (data.providerMethod === 'plan_reentered') {
          onPlanReentered?.(this.backendId, this.conversationId, event.sequence, live);
        }
      } else if (type === 'turn.completed') {
        const deferred = Boolean(turnId && this.deferredSmartHandoffs.has(turnId));
        onTurnCompleted?.(this.backendId, this.conversationId, event.sequence, deferred);
      }
    }
  }

  /** Pages the journal forward from the applied sequence; resolves whether it reached the journal's end. */
  private async fillForward(): Promise<boolean> {
    const api = this.link?.api();
    if (!api || this.filling || this.closed) return false;
    this.filling = true;
    const epoch = this.epoch;
    let reached = false;
    try {
      for (;;) {
        const runtime = this.state.get().runtime;
        if (!runtime) break;
        const page = await this.decryptedPage(api.replayEvents(this.conversationId, runtime.appliedSequence, FORWARD_PAGE, 'full'), 'full', { start: false });
        const current = this.state.get().runtime;
        if (!current || this.stale(epoch)) break;
        const update = applyConversationRuntimeEvents(current, page.events);
        if (update.state !== current) this.patch({ runtime: update.state });
        // Live events a gap held back are applied here: their effects still run once.
        this.applyExtensionEffects(update.state, update.appliedEvents);
        this.notifyPlanHandoffs(update.appliedEvents, false);
        if (update.state.appliedSequence <= runtime.appliedSequence && update.missingSequences.length) {
          // The journal did not move us past the hole (desktop: rec.gapError);
          // stop here instead of refetching it for every new event.
          this.stalledAt = update.state.appliedSequence;
          this.patch({ error: t('rec.gapError') });
          break;
        }
        if (!page.hasMore || !page.events.length) {
          reached = true;
          break;
        }
      }
    } catch (error) {
      if (!this.stale(epoch)) this.patch({ error: commandMessage(error) });
    } finally {
      this.filling = false;
    }
    return reached;
  }

  /** A running turn whose `turn.started` lies below the window: page back to it so stop can name it. */
  private resolveTurn(): Promise<string> {
    const existing = this.state.get().runtime?.activeTurnId;
    if (existing) return Promise.resolve(existing);
    if (this.turnLookup) return this.turnLookup;
    const api = this.link?.api();
    const target = this.target;
    const cursorStart = this.state.get().runtime
      ? this.floor
      : target.kind === 'conversation' ? target.lastSequence : 0;
    const work = (async (): Promise<string> => {
      for (let cursor = cursorStart; api && cursor > 0 && !this.closed;) {
        const active = this.state.get().runtime?.activeTurnId;
        if (active) return active;
        const page = await api.replayEventsBefore(this.conversationId, cursor, TURN_SEARCH_PAGE, 'summary');
        // Lifecycle envelopes are readable without decrypting the payloads.
        for (let index = page.events.length - 1; index >= 0; index -= 1) {
          const event = page.events[index];
          const type = canonicalConversationEventType(event);
          if (type === 'turn.completed' || type === 'turn.failed' || type === 'turn.cancelled' || type === 'turn.interrupted') return '';
          if (type === 'turn.started') {
            const current = this.state.get().runtime;
            if (current && !current.activeTurnId) this.patch({ runtime: adoptConversationRuntimeTurn(current, event) });
            return toAgentEventEnvelope(event).turnId ?? this.state.get().runtime?.activeTurnId ?? '';
          }
        }
        const oldest = page.events[0]?.sequence ?? 0;
        if (!page.hasMore || oldest <= 1) return '';
        cursor = oldest - 1;
      }
      return '';
    })().finally(() => {
      if (this.turnLookup === work) this.turnLookup = null;
    });
    this.turnLookup = work;
    return work;
  }

  /**
   * `capture`: the page joins the local cache (as ciphertext). Full-detail
   * pages only extend a tail being captured, and leave out events that point
   * at sealed full-detail frames (about 1 MiB each). A page that arrives
   * after the session closed is neither cached nor decrypted: it comes back
   * empty, and its caller drops it.
   */
  private async decryptedPage(request: Promise<ConversationReplay>, detail: Detail, capture?: { start: boolean }): Promise<ConversationReplay> {
    const epoch = this.epoch;
    const since = performance.now();
    const page = await request;
    // The round trip, reading, opening and parsing the page (its request was sealed before `since`), then the decrypt.
    perfMark(`chat page ${detail} ${page.events.length} fetched`, since);
    if (this.stale(epoch)) return { ...page, events: [], hasMore: false };
    const decryptAt = performance.now();
    try {
      const opened = await this.decryptPageEvents(page, detail, epoch, capture);
      this.receiptEvents(opened.events);
      this.bindSubmission(opened.events);
      return opened;
    } finally {
      perfMark(`chat page ${detail} ${page.events.length} decrypted`, decryptAt);
    }
  }

  private async decryptPageEvents(page: ConversationReplay, detail: Detail, epoch: number, capture?: { start: boolean }): Promise<ConversationReplay> {
    if (capture && this.deps.cache) {
      const events = detail === 'summary' ? page.events : page.events.filter((event) => !referencesFrames(event.payload));
      this.deps.cache.capture(this.backendId, this.conversationId, events, detail === 'summary' ? page.frames : undefined, { start: capture.start && detail === 'summary' });
    }
    const { frames: wireFrames, ...rest } = page;
    const events = await this.openSliced(page.events, parseFrames(wireFrames), detail, epoch);
    return events ? { ...rest, events } : { ...rest, events: [], hasMore: false };
  }

  /**
   * The protocol's `decryptPage`, in slices that give the JS thread back
   * (frames are parsed once by the caller), then normalized. `null` once the
   * session closed: the rest is not decrypted.
   */
  private async openSliced(events: readonly HistoryWireEvent[], frames: HistoryFrames, detail: Detail, epoch: number): Promise<ConversationEvent[] | null> {
    let opened: readonly HistoryWireEvent[] = events;
    if (historyEventsNeedDecryption(events)) {
      const decryptor = await this.deps.decryptor(this.backendId);
      // The whole page's keys in one request: each slice would fetch its own.
      await decryptor.prefetchKeys(events, { frames, detail, conversationId: this.conversationId });
      if (this.stale(epoch)) return null;
      const yieldTurnNow = this.deps.yieldTurn ?? yieldTurn;
      const decrypted: HistoryWireEvent[] = [];
      let sliceAt = performance.now();
      for (let start = 0; start < events.length; start += DECRYPT_SLICE) {
        if (start && performance.now() - sliceAt >= DECRYPT_SLICE_MS) {
          await yieldTurnNow();
          if (this.stale(epoch)) return null;
          sliceAt = performance.now();
        }
        decrypted.push(...await decryptor.decryptEvents(events.slice(start, start + DECRYPT_SLICE), { frames, detail, conversationId: this.conversationId }));
      }
      opened = decrypted;
    }
    return opened.map(normalizeConversationEvent).filter((event): event is ConversationEvent => event !== null);
  }

  /** Work started before the latest close (or the session is closed now). */
  private stale(epoch: number): boolean {
    return this.closed || epoch !== this.epoch;
  }

  private enqueue(work: () => Promise<unknown>): void {
    this.queue = this.queue.then(work).then(() => undefined, (error: unknown) => this.patch({ error: commandMessage(error) }));
  }

  private patch(patch: Partial<ChatState>): void {
    this.state.set((state) => ({ ...state, ...patch }));
    if (patch.runtime && this.deps.receipts) this.refillReceipts(patch.runtime);
  }

  /** A prompt with attachments was accepted: its message shows them (`SentAttachmentReceipts.sent`). */
  private receiptSent(requestId: string, turnId: unknown, text: string, content: readonly PromptContentRef[]): void {
    const receipts = this.deps.receipts;
    if (!receipts || !content.length || !this.conversationId) return;
    receipts.store.sent(receiptScope(this.backendId, this.conversationId), {
      requestId, ...(typeof turnId === 'string' && turnId ? { turnId } : {}),
    }, text, content, receipts.ephemeral(this.backendId, this.conversationId));
  }

  private receiptEvents(events: readonly ConversationEvent[]): void {
    const receipts = this.deps.receipts;
    if (!receipts || !events.length || !this.conversationId) return;
    receipts.store.ingest(receiptScope(this.backendId, this.conversationId), events, receipts.ephemeral(this.backendId, this.conversationId));
  }

  /**
   * Receipts read back from storage hold only ids: a shown message they
   * belong to is read once in full detail, whose `retryRequest` holds the
   * attachments it was sent with (the desktop's `refillSentAttachments`).
   * Off the session's queue, one request per message; a failure leaves the
   * row without them.
   */
  private refillReceipts(runtime: ConversationRuntime): void {
    const receipts = this.deps.receipts;
    if (!receipts || !this.conversationId || this.link?.status.get().phase !== 'open') return;
    const reads = receipts.store.takeRefills(receiptScope(this.backendId, this.conversationId), runtime.timeline);
    const api = reads.length ? this.link.api() : null;
    if (!api) return;
    const conversationId = this.conversationId;
    for (const { sequence } of reads) {
      void this.decryptedPage(api.replayEvents(conversationId, sequence - 1, 1, 'full'), 'full').catch((error: unknown) => {
        console.warn('attachments: reading a sent message back failed', error);
      });
    }
  }
}

function isCheckpointEvent(type: string): boolean {
  return type === 'checkpoint.created' || type === 'checkpoint.restored';
}

/** The dialog an approval event is about (`permissionId`, or an older `requestId`). */
function permissionIdOf(event: ConversationEvent): string {
  const payload = event.payload;
  if (!payload || typeof payload !== 'object') return '';
  const id = 'permissionId' in payload ? payload.permissionId : 'requestId' in payload ? payload.requestId : undefined;
  return typeof id === 'string' ? id : '';
}

/** A payload sealed into frames points at them (`$enc.fr`). */
function referencesFrames(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object' || !('$enc' in payload)) return false;
  const enc = payload.$enc;
  return Boolean(enc && typeof enc === 'object' && 'fr' in enc && enc.fr);
}
