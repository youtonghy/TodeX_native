import {
  adoptConversationRuntimeTurn,
  applyConversationRuntimeEvents,
  createConversationRuntime,
  prependConversationRuntimeEvents,
  type ConversationRuntime,
  type RuntimePermission,
} from '@todex/protocol/conversationRuntime';
import { HISTORY_ENCRYPTION_CAPABILITY, normalizeConversationEvent, type ConversationEvent, type ConversationManifest, type ConversationReplay, type ProviderKind } from '@todex/protocol/v2';
import { parseFrames, type HistoryDecryptor } from '@todex/protocol/historyEncryption';
import { classifyPendingRequest, permissionDecision, type PendingRequest, type PermissionOption } from '@todex/protocol/todex';
import { t } from '../i18n';
import { ProtocolCommandError } from './commands';
import type { HistoryLinks } from './historyKeys';
import { historyErrorMessage } from './historyKeys';
import type { LinkHandle } from './link';
import { createStore, type Store } from './store';

/** Events per history page (full detail; a page also caps at ~8 MiB server-side). */
export const HISTORY_PAGE = 100;
const FORWARD_PAGE = 200;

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
};

export type ChatDeps = {
  links: HistoryLinks;
  decryptor: (backendId: string) => Promise<Pick<HistoryDecryptor, 'decryptPage' | 'decryptEvents'>>;
  /** The backend created the draft's conversation. */
  onCreated: (backendId: string, manifest: ConversationManifest) => void;
};

export type SendOptions = { model?: string; reasoningEffort?: string };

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
  private buffered: ConversationEvent[] = [];
  private filling = false;
  private closed = false;
  private stopListening: () => void = () => undefined;

  constructor(
    readonly backendId: string,
    private target: ChatTarget,
    private readonly deps: ChatDeps,
  ) {
    this.state = createStore<ChatState>({
      conversationId: target.kind === 'conversation' ? target.conversationId : '',
      runtime: target.kind === 'draft' ? createConversationRuntime('', target.workspaceId) : null,
      opening: target.kind === 'conversation',
      hasEarlier: false,
      loadingEarlier: false,
      sending: false,
      error: '',
      readOnly: target.kind === 'conversation' && target.readOnly,
    });
  }

  private get link(): LinkHandle | undefined {
    return this.deps.links.link(this.backendId);
  }

  private get conversationId(): string {
    return this.state.get().conversationId;
  }

  open(): void {
    this.stopListening = this.deps.links.listen({
      onOpen: (link) => {
        // Server subscriptions are per socket: subscribe again where we stopped.
        if (link.id === this.backendId && this.conversationId && this.state.get().runtime) void this.subscribe();
      },
      onMessage: (link, message, raw) => {
        if (link.id !== this.backendId || message.type !== 'conversation.event') return;
        const payload = message.payload ?? {};
        const event = normalizeConversationEvent(payload);
        if (!event || event.conversationId !== this.conversationId) return;
        this.enqueue(async () => {
          const decryptor = await this.deps.decryptor(this.backendId);
          const [decrypted] = await decryptor.decryptEvents([payload], { frames: parseFrames(raw.frames), detail: 'full', conversationId: event.conversationId });
          const normalized = normalizeConversationEvent(decrypted);
          if (normalized) this.ingest([normalized]);
        });
      },
    });
    if (this.target.kind === 'conversation') void this.openTail(this.target);
  }

  close(): void {
    this.closed = true;
    this.stopListening();
    const id = this.conversationId;
    if (id) void this.link?.request('conversation.unsubscribe', { conversationId: id }).catch(() => undefined);
  }

  /** Pages the next older window in below the floor. */
  async loadEarlier(): Promise<void> {
    const { runtime, loadingEarlier } = this.state.get();
    const api = this.link?.api();
    if (!runtime || loadingEarlier || this.floor <= 0 || !api) return;
    this.patch({ loadingEarlier: true });
    try {
      const page = await this.decryptedPage(api.replayEventsBefore(this.conversationId, this.floor, HISTORY_PAGE, 'full'));
      // Only events below the floor are history; the window above is already projected.
      const events = page.events.filter((event) => event.sequence <= this.floor);
      const first = events[0]?.sequence ?? 0;
      this.floor = page.hasMore && first > 1 ? first - 1 : 0;
      const current = this.state.get().runtime;
      if (current && events.length) this.patch({ runtime: prependConversationRuntimeEvents(current, events) });
      this.patch({ hasEarlier: this.floor > 0 });
    } catch (error) {
      this.patch({ error: commandMessage(error) });
    } finally {
      this.patch({ loadingEarlier: false });
    }
  }

  /** Sends a prompt; a draft is created on the backend first. Never resent after a lost acknowledgement. */
  async send(text: string, options: SendOptions = {}): Promise<boolean> {
    const link = this.link;
    if (!link || !text.trim() || this.state.get().sending) return false;
    this.patch({ sending: true, error: '' });
    try {
      if (this.target.kind === 'draft') await this.createFromDraft(this.target);
      await link.request('conversation.prompt', {
        conversationId: this.conversationId,
        text,
        ...(options.model ? { model: options.model } : {}),
        ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
      }, 30_000);
      return true;
    } catch (error) {
      this.patch({ error: commandMessage(error) });
      // A rejected prompt was never accepted: the caller keeps the draft text.
      return error instanceof ProtocolCommandError && error.state === 'unknown';
    } finally {
      this.patch({ sending: false });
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

  async respond(permission: RuntimePermission, selection: boolean | PermissionOption): Promise<void> {
    try {
      await this.link?.request('conversation.permission.respond', {
        conversationId: this.conversationId,
        permissionId: permission.id,
        decision: permissionDecision(selection),
      });
    } catch (error) {
      this.patch({ error: commandMessage(error) });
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
    if (!api) {
      this.patch({ opening: false, error: t('history.notConnected') });
      return;
    }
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
    const buffered = this.buffered.filter((event) => event.sequence > floor);
    this.buffered = [];
    if (buffered.length) this.ingest(buffered);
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
  private ingest(events: readonly ConversationEvent[]): void {
    const runtime = this.state.get().runtime;
    if (!runtime) {
      this.buffered.push(...events);
      return;
    }
    const update = applyConversationRuntimeEvents(runtime, events);
    if (update.state !== runtime) this.patch({ runtime: update.state });
    if (update.missingSequences.length && !this.filling) this.enqueue(() => this.fillForward());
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
