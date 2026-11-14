import {
  adoptConversationRuntimeTurn,
  applyConversationRuntimeEvents,
  createConversationRuntime,
  prependConversationRuntimeEvents,
  type ConversationRuntime,
  type RuntimePermission,
} from '@todex/protocol/conversationRuntime';
import {
  HISTORY_ENCRYPTION_CAPABILITY,
  normalizeConversationEvent,
  type ConversationEvent,
  type ConversationManifest,
  type ConversationReplay,
  type ConversationSchedule,
  type PermissionMode,
  type PromptAfterPlan,
  type PromptContentRef,
  type PromptSkillRef,
  type ProviderKind,
  type WorkMode,
} from '@todex/protocol/v2';
import { parseFrames, type HistoryDecryptor } from '@todex/protocol/historyEncryption';
import { followUpQueueFrame } from '@todex/protocol/conversationCommands';
import { classifyPendingRequest, permissionDecision, type PendingRequest, type PermissionOption } from '@todex/protocol/todex';
import { t } from '../i18n';
import { ProtocolCommandError } from './commands';
import type { HistoryLinks } from './historyKeys';
import { historyErrorMessage } from './historyKeys';
import type { LinkHandle } from './link';
import { activeSchedule, setConversationSchedule } from './schedules';
import { createStore, type Store } from './store';

/** Events per history page (full detail; a page also caps at ~8 MiB server-side). */
export const HISTORY_PAGE = 100;
const FORWARD_PAGE = 200;
/** Upper bound on pages one "load earlier" tap fetches while looking for the previous user message. */
const EARLIER_PAGES_PER_LOAD = 20;

/** User messages in a runtime's timeline (the protocol projects them as `outgoing` rows). */
function countUserMessages(runtime: ConversationRuntime): number {
  let count = 0;
  for (const entry of runtime.timeline) if (entry.kind === 'outgoing') count += 1;
  return count;
}

export type ChatTarget =
  | { kind: 'conversation'; conversationId: string; workspaceId: string; lastSequence: number; running: boolean; readOnly: boolean }
  | { kind: 'draft'; workspaceId: string; workspacePath: string; scratch: boolean; provider: ProviderKind };

export type ChatState = {
  conversationId: string;
  runtime: ConversationRuntime | null;
  opening: boolean;
  /** Events below the floor stay unloaded until `loadEarlier`. */
  hasEarlier: boolean;
  loadingEarlier: boolean;
  sending: boolean;
  error: string;
  readOnly: boolean;
  /** The conversation's schedule (from its manifest): while active, messages are queued until its time. */
  schedule: ConversationSchedule | null;
};

export type ChatDeps = {
  links: HistoryLinks;
  decryptor: (backendId: string) => Promise<Pick<HistoryDecryptor, 'decryptPage' | 'decryptEvents'>>;
  /** The backend created the draft's conversation. */
  onCreated: (backendId: string, manifest: ConversationManifest) => void;
  /** Ids for queued messages (tests pin them). */
  newItemId?: () => string;
  /** New history keys arrived for a backend (rows that were locked may open). */
  onUnlocked?: (listener: (backendId: string, conversationIds?: readonly string[]) => void) => () => void;
  /** Smart work mode: Claude Code's plan was approved and execution started (`live` separates stream from replay). */
  onPlanHandoff?: (backendId: string, conversationId: string, sequence: number, live: boolean) => void;
};

/** What the next prompt carries besides its text (the desktop's `v2PromptFields`). */
export type SendOptions = {
  model?: string;
  reasoningEffort?: string;
  permissionMode?: PermissionMode;
  workMode?: WorkMode;
  afterPlan?: PromptAfterPlan;
  content?: PromptContentRef[];
  /** Catalog skills attached with `@skill:` or `#`. */
  skills?: PromptSkillRef[];
};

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
 * what a phone needs): it opens from the journal tail (seeding the floor
 * right below the page, so only that window projects), subscribes for live
 * events, fills gaps forward over HTTP, pages earlier history in below the
 * floor, finds the running turn when its start lies below the window, and
 * re-subscribes after reconnects. Events are decrypted and applied one batch
 * at a time, in order. A draft becomes a conversation on its first prompt.
 */
export class ChatSession {
  readonly state: Store<ChatState>;
  private floor = 0;
  private queue: Promise<void> = Promise.resolve();
  private buffered: { event: ConversationEvent; live: boolean }[] = [];
  private filling = false;
  private closed = false;
  private opened = false;
  /** Applied sequence a forward fill could not get past (a hole in the journal); not refetched until it moves. */
  private stalledAt = -1;
  private stopListening: () => void = () => undefined;
  private readonly newItemId: () => string;

  constructor(
    readonly backendId: string,
    private target: ChatTarget,
    private readonly deps: ChatDeps,
  ) {
    this.newItemId = deps.newItemId ?? (() => `m_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
    this.state = createStore<ChatState>({
      conversationId: target.kind === 'conversation' ? target.conversationId : '',
      runtime: target.kind === 'draft' ? createConversationRuntime('', target.workspaceId) : null,
      opening: target.kind === 'conversation',
      hasEarlier: false,
      loadingEarlier: false,
      sending: false,
      error: '',
      readOnly: target.kind === 'conversation' && target.readOnly,
      schedule: null,
    });
  }

  private get link(): LinkHandle | undefined {
    return this.deps.links.link(this.backendId);
  }

  private get conversationId(): string {
    return this.state.get().conversationId;
  }

  open(): void {
    this.closed = false;
    openChatSessions.set((sessions) => (sessions.includes(this) ? sessions : [...sessions, this]));
    const stopLinks = this.deps.links.listen({
      onOpen: (link) => {
        if (link.id !== this.backendId || !this.conversationId) return;
        // Opened before the link was up: open now. Otherwise server
        // subscriptions are per socket: subscribe again where we stopped.
        if (!this.opened && this.target.kind === 'conversation') void this.openTail(this.target);
        else if (this.state.get().runtime) void this.subscribe();
      },
      onMessage: (link, message, raw) => {
        if (link.id !== this.backendId) return;
        const payload = message.payload ?? {};
        // The backend ended this conversation's subscription (a failed replay,
        // the conversation went away): say so and subscribe once more.
        if (message.type === 'server.error' && !message.id && payload.conversationId === this.conversationId) {
          this.patch({ error: typeof payload.message === 'string' && payload.message ? payload.message : t('rec.gapError') });
          this.enqueue(() => this.subscribe());
          return;
        }
        if (message.type !== 'conversation.event') return;
        const event = normalizeConversationEvent(payload);
        if (!event || event.conversationId !== this.conversationId) return;
        this.enqueue(async () => {
          try {
            const decryptor = await this.deps.decryptor(this.backendId);
            const [decrypted] = await decryptor.decryptEvents([payload], { frames: parseFrames(raw.frames), detail: 'full', conversationId: event.conversationId });
            const normalized = normalizeConversationEvent(decrypted);
            if (normalized) this.ingest([normalized], true);
          } catch {
            // The event could not be opened now (keys unreachable): fetch it
            // again from the journal instead of losing it.
            await this.fillForward();
          }
        });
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
    if (this.target.kind === 'conversation') void this.openTail(this.target);
  }

  /** Reprojects the loaded window (new keys may open rows that were locked). */
  private async reload(): Promise<void> {
    const runtime = this.state.get().runtime;
    if (!runtime || this.target.kind !== 'conversation') return;
    this.buffered = [];
    this.stalledAt = -1;
    await this.openTail({ ...this.target, lastSequence: Math.max(runtime.appliedSequence, runtime.highWaterSequence) });
  }

  close(): void {
    this.closed = true;
    openChatSessions.set((sessions) => sessions.filter((session) => session !== this));
    this.stopListening();
    const id = this.conversationId;
    if (id) void this.link?.request('conversation.unsubscribe', { conversationId: id }).catch(() => undefined);
  }

  /**
   * Pages older history in below the floor until it reaches the previous user
   * message, so one tap shows a whole earlier task (prompt, steps and reply)
   * rather than a fixed slice of it. Stops at the journal's start, or after
   * `EARLIER_PAGES_PER_LOAD` pages for a very long task (the next tap goes on).
   */
  async loadEarlier(): Promise<void> {
    const { runtime, loadingEarlier } = this.state.get();
    const api = this.link?.api();
    if (!runtime || loadingEarlier || this.floor <= 0 || !api) return;
    this.patch({ loadingEarlier: true });
    try {
      for (let pages = 0; pages < EARLIER_PAGES_PER_LOAD && this.floor > 0 && !this.closed; pages += 1) {
        const floor = this.floor;
        const page = await this.decryptedPage(api.replayEventsBefore(this.conversationId, floor, HISTORY_PAGE, 'full'));
        // Only events below the floor are history; the window above is already projected.
        const events = page.events.filter((event) => event.sequence <= floor);
        const first = events[0]?.sequence ?? 0;
        this.floor = page.hasMore && first > 1 ? first - 1 : 0;
        const current = this.state.get().runtime;
        let reachedPrompt = false;
        if (current && events.length) {
          const next = prependConversationRuntimeEvents(current, events);
          reachedPrompt = countUserMessages(next) > countUserMessages(current);
          this.patch({ runtime: next });
        }
        this.patch({ hasEarlier: this.floor > 0 });
        if (reachedPrompt) break;
      }
    } catch (error) {
      this.patch({ error: commandMessage(error) });
    } finally {
      this.patch({ loadingEarlier: false });
    }
  }

  /** Sends a prompt; a draft is created on the backend first. Never resent after a lost acknowledgement. */
  async send(text: string, options: SendOptions = {}): Promise<boolean> {
    const link = this.link;
    const content = options.content ?? [];
    const skills = options.skills ?? [];
    if (!link || (!text.trim() && !content.length && !skills.length) || this.state.get().sending) return false;
    this.patch({ sending: true, error: '' });
    try {
      if (this.target.kind === 'draft') await this.createFromDraft(this.target);
      const fields = {
        text,
        ...(options.model ? { model: options.model } : {}),
        ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
        ...(options.permissionMode ? { permissionMode: options.permissionMode } : {}),
        ...(options.workMode ? { workMode: options.workMode } : {}),
        ...(options.afterPlan ? { afterPlan: options.afterPlan } : {}),
        ...(skills.length ? { skills } : {}),
        ...(content.length ? { content } : {}),
      };
      if (activeSchedule(this.state.get().schedule)) {
        // A scheduled conversation refuses prompts: the backend holds queued
        // messages until its time (the desktop's `queueV2FollowUp`). The item
        // id makes a resend after a lost answer harmless.
        const frame = followUpQueueFrame('add', this.conversationId, { ...fields, itemId: this.newItemId() });
        await link.request(frame.type, frame.payload, 30_000);
        return true;
      }
      await link.request('conversation.prompt', { conversationId: this.conversationId, ...fields }, 30_000);
      return true;
    } catch (error) {
      this.patch({ error: commandMessage(error) });
      // A rejected prompt was never accepted: the caller keeps the draft text.
      return error instanceof ProtocolCommandError && error.state === 'unknown';
    } finally {
      this.patch({ sending: false });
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
      this.patch({ error: commandMessage(error) });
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
      this.patch({ error: commandMessage(error) });
      return false;
    }
  }

  /** Stops the running turn (first-party clients always name it). */
  async stop(): Promise<void> {
    const runtime = this.state.get().runtime;
    if (!runtime?.activeTurnId) return;
    try {
      await this.link?.request('conversation.cancel', { conversationId: this.conversationId, turnId: runtime.activeTurnId });
    } catch (error) {
      this.patch({ error: commandMessage(error) });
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
    try {
      await link.request('conversation.permission.respond', {
        conversationId: this.conversationId,
        permissionId: permission.id,
        decision: permissionDecision(selection, data),
      });
      return true;
    } catch (error) {
      this.patch({ error: commandMessage(error) });
      return false;
    } finally {
      this.enqueue(() => this.fillForward());
    }
  }

  clearError(): void {
    this.patch({ error: '' });
  }

  private async createFromDraft(draft: Extract<ChatTarget, { kind: 'draft' }>): Promise<void> {
    const api = this.link?.api();
    if (!api) throw new Error(t('history.notConnected'));
    const manifest = await api.createConversation(draft.scratch
      ? { provider: draft.provider, scratchWorkspace: true }
      : { provider: draft.provider, workspace: draft.workspacePath });
    this.target = { kind: 'conversation', conversationId: manifest.id, workspaceId: draft.workspaceId, lastSequence: manifest.lastSequence, running: false, readOnly: false };
    this.floor = 0;
    this.patch({ conversationId: manifest.id, runtime: createConversationRuntime(manifest.id, draft.workspaceId) });
    this.deps.onCreated(this.backendId, manifest);
    await this.subscribe();
  }

  private async openTail(target: Extract<ChatTarget, { kind: 'conversation' }>): Promise<void> {
    const api = this.link?.api();
    // Not connected yet: the link's onOpen opens it.
    if (!api) return;
    this.opened = true;
    try {
      if (target.lastSequence > 0) {
        const page = await this.decryptedPage(api.replayEventsBefore(target.conversationId, target.lastSequence, HISTORY_PAGE, 'full'));
        const last = page.events[page.events.length - 1];
        if (last && last.sequence !== target.lastSequence && page.events[0]?.sequence === 1) {
          // A backend without reverse paging answered a forward page: project from 0.
          this.seed(0);
        } else {
          const first = page.events[0]?.sequence ?? 1;
          this.seed(page.hasMore && first > 1 ? first - 1 : 0);
        }
        this.ingest(page.events);
      } else {
        this.seed(0);
      }
      await this.subscribe();
      if (target.running) void this.resolveTurn();
    } catch (error) {
      this.patch({ error: commandMessage(error) });
    } finally {
      this.patch({ opening: false });
    }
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

  private async subscribe(): Promise<void> {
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
    } catch (error) {
      this.patch({ error: commandMessage(error) });
    }
  }

  /** Applies events in sequence order; a gap is filled forward over HTTP. */
  private ingest(events: readonly ConversationEvent[], live = false): void {
    const runtime = this.state.get().runtime;
    if (!runtime) {
      for (const event of events) this.buffered.push({ event, live });
      return;
    }
    const update = applyConversationRuntimeEvents(runtime, events);
    if (update.state !== runtime) this.patch({ runtime: update.state });
    this.notifyPlanHandoffs(events, live);
    if (update.missingSequences.length && !this.filling && update.state.appliedSequence !== this.stalledAt) {
      this.enqueue(() => this.fillForward());
    }
  }

  private notifyPlanHandoffs(events: readonly ConversationEvent[], live: boolean): void {
    const onPlanHandoff = this.deps.onPlanHandoff;
    if (!onPlanHandoff) return;
    for (const event of events) {
      if (event.type !== 'provider.event') continue;
      const payload = event.payload;
      if (!payload || typeof payload !== 'object' || !('providerMethod' in payload)) continue;
      if (payload.providerMethod !== 'plan_handoff') continue;
      onPlanHandoff(this.backendId, this.conversationId, event.sequence, live);
    }
  }

  private async fillForward(): Promise<void> {
    const api = this.link?.api();
    if (!api || this.filling || this.closed) return;
    this.filling = true;
    try {
      for (;;) {
        const runtime = this.state.get().runtime;
        if (!runtime) break;
        const page = await this.decryptedPage(api.replayEvents(this.conversationId, runtime.appliedSequence, FORWARD_PAGE, 'full'));
        const current = this.state.get().runtime;
        if (!current) break;
        const update = applyConversationRuntimeEvents(current, page.events);
        if (update.state !== current) this.patch({ runtime: update.state });
        this.notifyPlanHandoffs(page.events, false);
        if (update.state.appliedSequence <= runtime.appliedSequence && update.missingSequences.length) {
          // The journal did not move us past the hole (desktop: rec.gapError);
          // stop here instead of refetching it for every new event.
          this.stalledAt = update.state.appliedSequence;
          this.patch({ error: t('rec.gapError') });
          break;
        }
        if (!page.hasMore || !page.events.length) break;
      }
    } catch (error) {
      this.patch({ error: commandMessage(error) });
    } finally {
      this.filling = false;
    }
  }

  /** A running turn whose `turn.started` lies below the window: page back to it so stop can name it. */
  private async resolveTurn(): Promise<void> {
    const api = this.link?.api();
    for (let cursor = this.floor; api && cursor > 0 && !this.closed;) {
      if (this.state.get().runtime?.activeTurnId) return;
      const page = await api.replayEventsBefore(this.conversationId, cursor, HISTORY_PAGE, 'summary');
      // Lifecycle envelopes are readable without decrypting the payloads.
      for (let index = page.events.length - 1; index >= 0; index -= 1) {
        const event = page.events[index];
        if (event.type === 'turn.completed' || event.type === 'turn.failed' || event.type === 'turn.cancelled' || event.type === 'turn.interrupted') return;
        if (event.type === 'turn.started') {
          const current = this.state.get().runtime;
          if (current && !current.activeTurnId) this.patch({ runtime: adoptConversationRuntimeTurn(current, event) });
          return;
        }
      }
      const oldest = page.events[0]?.sequence ?? 0;
      if (!page.hasMore || oldest <= 1) return;
      cursor = oldest - 1;
    }
  }

  private async decryptedPage(request: Promise<ConversationReplay>): Promise<ConversationReplay> {
    const page = await request;
    const decryptor = await this.deps.decryptor(this.backendId);
    const decrypted = await decryptor.decryptPage(page, 'full', this.conversationId);
    return { ...decrypted, events: decrypted.events.map(normalizeConversationEvent).filter((event): event is ConversationEvent => event !== null) };
  }

  private enqueue(work: () => Promise<void>): void {
    this.queue = this.queue.then(work).catch((error: unknown) => this.patch({ error: commandMessage(error) }));
  }

  private patch(patch: Partial<ChatState>): void {
    this.state.set((state) => ({ ...state, ...patch }));
  }
}
