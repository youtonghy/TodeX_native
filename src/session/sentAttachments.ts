import { canonicalConversationEventType, type ConversationEvent } from '@todex/protocol/v2';
import { historyRetryRequest } from '@todex/protocol/historyEncryption';
import type { KeyValueStore } from '../platform/storage';
import { t } from '../i18n';
import { createStore, type Store } from './store';

// Attachments shown under a sent message, ported from the desktop's
// `session/sentAttachments.ts`: the list is rebuilt from the prompt's
// `content` items, which an end-to-end encrypted user message carries as
// `retryRequest` (full detail only; summaries drop it, TodeX_backend
// `docs/history-encryption.md` §7). Stored receipts hold only which message
// had attachments, never names, text or previews; such a message is read
// once in full detail when it shows (the desktop's `refillSentAttachments`).

export type SentAttachment = {
  id: string;
  kind: 'image' | 'file';
  name: string;
  mimeType: string;
  sizeBytes: number | null;
  /** A data URL, or (this device's own uploads) the local file the image was picked from. */
  previewUrl?: string;
  /** Text payloads stay with the receipt so sent files can be re-previewed. */
  textContent?: string;
  /**
   * The phone's addition: where the backend keeps a `file` / `localImage`
   * item, so a preview can read a workspace file the desktop leaves unread.
   */
  path?: string;
};

export type SentAttachmentRecord = {
  /** The conversation's scope (`conversationKey(backendId, conversationId)` on the phone). */
  conversationId: string;
  requestId: string;
  eventId?: string;
  turnId?: string;
  text: string;
  attachments: SentAttachment[];
  /** Read back from storage, which keeps only the ids: `text` and
   * `attachments` are empty until the message is read from history again
   * (`attachmentsFromRequestContent`). */
  restored?: true;
  /** A private conversation's receipt: never stored (the desktop's `withoutPrivateEntries`). */
  ephemeral?: true;
};

/** What is stored of a receipt: which message it belongs to, never its text,
 * file names or previews (those stay in the encrypted history). */
export type StoredSentAttachmentRecord = Pick<SentAttachmentRecord, 'conversationId' | 'requestId' | 'eventId' | 'turnId'>;

export function storedSentAttachmentRecords(records: readonly SentAttachmentRecord[]): StoredSentAttachmentRecord[] {
  return records.map(({ conversationId, requestId, eventId, turnId }) => ({
    conversationId, requestId, ...(eventId ? { eventId } : {}), ...(turnId ? { turnId } : {}),
  }));
}

/** Receipts read from storage, as content-less records. `hadContent` is set
 * when an older build stored their text or previews, which the caller then
 * overwrites. */
export function restoreSentAttachmentRecords(stored: unknown): { records: SentAttachmentRecord[]; hadContent: boolean } {
  if (!Array.isArray(stored)) return { records: [], hadContent: false };
  let hadContent = false;
  const records = stored.flatMap((value): SentAttachmentRecord[] => {
    const item = object(value);
    if ('text' in item || 'attachments' in item) hadContent = true;
    if (typeof item.conversationId !== 'string' || !item.conversationId || typeof item.requestId !== 'string' || !item.requestId) return [];
    return [{
      conversationId: item.conversationId, requestId: item.requestId,
      ...(typeof item.eventId === 'string' ? { eventId: item.eventId } : {}),
      ...(typeof item.turnId === 'string' ? { turnId: item.turnId } : {}),
      text: '', attachments: [], restored: true,
    }];
  });
  return { records: pruneSentAttachmentRecords(records), hadContent };
}

const MAX_PREVIEW_LENGTH = 100 * 1024;

/** Oversized text still previews, truncated to the shared preview budget. */
function capText(text: string): string {
  return text.length > MAX_PREVIEW_LENGTH ? text.slice(0, MAX_PREVIEW_LENGTH) : text;
}

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function isUserMessage(event: ConversationEvent): boolean {
  if (canonicalConversationEventType(event) !== 'message.created') return false;
  const payload = object(event.payload);
  const role = payload.role ?? object(payload.message).role;
  return role === 'user' || role === 'human';
}

/**
 * Binds receipts to the user messages they were sent as: by the request id
 * the backend records (`clientRequestId`; a queued message's `itemId`), or,
 * the phone's addition, by the turn a direct prompt started (the phone does
 * not learn the command id the backend takes as `clientRequestId`, but
 * `conversation.prompt` answers with the `turnId`).
 */
export function bindSentAttachmentEvents(
  records: SentAttachmentRecord[], conversationId: string, events: readonly ConversationEvent[],
): SentAttachmentRecord[] {
  let changed = false;
  const next = records.map(record => {
    if (record.conversationId !== conversationId) return record;
    const event = events.find(candidate => {
      if (!isUserMessage(candidate)) return false;
      const payload = object(candidate.payload);
      return (payload.clientRequestId ?? payload.requestId) === record.requestId
        || (record.turnId !== undefined && payload.turnId === record.turnId);
    });
    if (!event) return record;
    const payload = object(event.payload);
    const turnId = typeof payload.turnId === 'string' ? payload.turnId : record.turnId;
    if (record.eventId === event.eventId && record.turnId === turnId) return record;
    changed = true;
    return { ...record, eventId: event.eventId, ...(turnId ? { turnId } : {}) };
  });
  return changed ? next : records;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

/** Attachments of a prompt's `content` items: the v2 request a user message
 * carries (`retryRequest.content`) or a legacy/native payload. */
export function attachmentsFromRequestContent(entryId: string, content: readonly unknown[]): SentAttachment[] {
  const attachments: SentAttachment[] = [];
  const imageName = () => t('sess.imageAttachmentName', { count: attachments.filter(attachment => attachment.kind === 'image').length + 1 });
  for (const value of content) {
    const item = object(value);
    const id = `${entryId}:attachment:${attachments.length}`;
    if (item.type === 'image') {
      const url = typeof item.url === 'string' ? item.url
        : typeof item.data === 'string' && typeof item.mimeType === 'string' ? `data:${item.mimeType};base64,${item.data}` : '';
      const match = /^data:(image\/(?:png|jpeg|gif|webp|avif|bmp));base64,[A-Za-z0-9+/]+={0,2}$/i.exec(url);
      if (!match?.[1]) continue;
      attachments.push({ id, kind: 'image', name: imageName(), mimeType: match[1].toLowerCase(), sizeBytes: null, previewUrl: url });
    } else if (item.type === 'localImage' && typeof item.path === 'string') {
      attachments.push({ id, kind: 'image', name: fileName(item.path) || imageName(), mimeType: 'image/*', sizeBytes: null, path: item.path });
    } else if (item.type === 'file' && typeof item.path === 'string') {
      attachments.push({ id, kind: 'file', name: typeof item.name === 'string' && item.name ? item.name : fileName(item.path), mimeType: 'application/octet-stream', sizeBytes: null, path: item.path });
    } else if (item.type === 'text' && typeof item.text === 'string') {
      const match = /^\[(附件|引用): ([^\r\n\]]+)\]\n/.exec(item.text);
      if (!match?.[2]) continue;
      // attachmentTextBlock() appends "Content:\n<text>"; a plain text file
      // follows its header line directly.
      const body = /\nContent:\n([\s\S]*)$/.exec(item.text)?.[1] ?? (match[1] === '附件' && !/\nMIME: /.test(item.text) ? item.text.slice(match[0].length) : undefined);
      attachments.push({ id, kind: 'file', name: match[2], mimeType: 'text/plain', sizeBytes: null,
        ...(body ? { textContent: capText(body) } : {}) });
    }
  }
  return attachments;
}

/** Records are ordered oldest first. Keep recent receipts and evict older previews first. */
export function pruneSentAttachmentRecords(records: readonly SentAttachmentRecord[]): SentAttachmentRecord[] {
  let remaining = 2 * 1024 * 1024;
  return records.filter(record => record && typeof record === 'object'
    && typeof record.conversationId === 'string' && Boolean(record.conversationId)
    && typeof record.requestId === 'string' && Boolean(record.requestId)
    && typeof record.text === 'string' && Array.isArray(record.attachments))
    .slice(-150).reverse().map(record => ({
    conversationId: record.conversationId,
    requestId: record.requestId,
    text: record.text,
    ...(typeof record.eventId === 'string' ? { eventId: record.eventId } : {}),
    ...(typeof record.turnId === 'string' ? { turnId: record.turnId } : {}),
    ...(record.restored ? { restored: true as const } : {}),
    ...(record.ephemeral ? { ephemeral: true as const } : {}),
    attachments: record.attachments.filter(attachment => attachment && typeof attachment === 'object'
      && typeof attachment.id === 'string' && (attachment.kind === 'image' || attachment.kind === 'file')
      && typeof attachment.name === 'string' && typeof attachment.mimeType === 'string'
      && (attachment.sizeBytes === null || (typeof attachment.sizeBytes === 'number' && Number.isFinite(attachment.sizeBytes) && attachment.sizeBytes >= 0)))
      .map(attachment => {
      const { id, kind, name, mimeType, sizeBytes, path } = attachment;
      const metadata: SentAttachment = { id, kind, name, mimeType, sizeBytes, ...(path ? { path } : {}) };
      const textContent = attachment.textContent;
      const kept = typeof textContent === 'string' && textContent
        && textContent.length <= MAX_PREVIEW_LENGTH && textContent.length <= remaining
        ? (remaining -= textContent.length, { ...metadata, textContent })
        : metadata;
      const previewUrl = attachment.previewUrl;
      // The phone's local previews (`file:` URIs) are tiny strings; data URLs share the budget.
      if (kind === 'image' && typeof previewUrl === 'string' && /^(file|content|ph):/.test(previewUrl)) return { ...kept, previewUrl };
      if (kind === 'image' && typeof previewUrl === 'string'
        && /^data:image\/[a-z+.-]+;base64,[A-Za-z0-9+/]*={0,2}$/i.test(previewUrl)
        && previewUrl.length <= MAX_PREVIEW_LENGTH && previewUrl.length <= remaining) {
        remaining -= previewUrl.length;
        return { ...kept, previewUrl };
      }
      return kept;
    }),
  })).reverse();
}

const STORAGE_KEY = 'chat.sentAttachments.v1';

/** The scope receipts are kept under: one conversation of one backend. */
export const receiptScope = (backendId: string, conversationId: string) => `${backendId}:${conversationId}`;
const NO_ATTACHMENTS: readonly SentAttachment[] = [];

/**
 * The receipts of every conversation, in memory with their content and on
 * the device as ids only (the desktop's `sentAttachments` store and its
 * `SENT_ATTACHMENTS_STORAGE_KEY`). Chat sessions feed it the events they
 * apply and the prompts they send; rows read a message's list with
 * `attachmentsFor`, which returns the same array while it is unchanged.
 */
export class SentAttachmentReceipts {
  readonly records: Store<SentAttachmentRecord[]> = createStore<SentAttachmentRecord[]>([]);
  /** Uploaded image paths and the local files they were picked from, while the app runs. */
  private readonly localPreviews = new Map<string, string>();
  /** Restored receipts already read back (or being read) this run, by event id: once per message, as on the desktop. */
  private readonly refilled = new Set<string>();
  private loaded: Promise<void> | null = null;

  constructor(private readonly kv: KeyValueStore | null) {}

  hydrate(): Promise<void> {
    this.loaded ??= (this.kv?.getJson(STORAGE_KEY) ?? Promise.resolve(null)).catch(() => null).then((stored) => {
      const { records, hadContent } = restoreSentAttachmentRecords(stored);
      // Receipts made before the stored ones arrived stay, newest last.
      const current = this.records.get();
      const known = new Set(current.map((record) => `${record.conversationId}\n${record.requestId}`));
      this.records.set(pruneSentAttachmentRecords([...records.filter((record) => !known.has(`${record.conversationId}\n${record.requestId}`)), ...current]));
      if (hadContent) this.persist();
    });
    return this.loaded;
  }

  /** Remembers where this device's uploaded images came from, so their tiles show a thumbnail. */
  rememberPreview(path: string, uri: string): void {
    this.localPreviews.set(path, uri);
  }

  /**
   * A prompt this device sent with `content`: `requestId` is what its user
   * message will carry as `clientRequestId` (a queued message's item id),
   * `turnId` the turn a direct prompt started. Nothing is kept for a prompt
   * without attachments, nor for one a full event already described.
   */
  sent(scope: string, ids: { requestId: string; turnId?: string }, text: string, content: readonly unknown[], ephemeral = false): void {
    const attachments = this.withPreviews(attachmentsFromRequestContent(ids.requestId, content));
    if (!attachments.length) return;
    const current = this.records.get();
    if (current.some((record) => record.conversationId === scope && !record.restored
      && (record.requestId === ids.requestId || (ids.turnId !== undefined && record.turnId === ids.turnId)))) return;
    this.update([...current, {
      conversationId: scope, requestId: ids.requestId, ...(ids.turnId ? { turnId: ids.turnId } : {}),
      text, attachments, ...(ephemeral ? { ephemeral: true as const } : {}),
    }]);
  }

  /**
   * Events a chat applied: binds receipts to their messages, and a user
   * message read in full detail (live, caught up, expanded) rebuilds its
   * list from the `retryRequest` it carries.
   */
  ingest(scope: string, events: readonly ConversationEvent[], ephemeral = false): void {
    let next = bindSentAttachmentEvents(this.records.get(), scope, events);
    for (const event of events) {
      if (!isUserMessage(event)) continue;
      const request = historyRetryRequest(event.payload);
      if (!request) continue;
      next = this.filled(next, scope, event, request, ephemeral);
    }
    if (next !== this.records.get()) this.update(next);
  }

  /**
   * Restored receipts of `scope` whose message `timeline` shows readably,
   * not read back yet this run: the caller reads each once in full detail
   * and hands the event to `ingest`. Marked as read here.
   */
  takeRefills(scope: string, timeline: readonly { id: string; kind: string; detailLocked?: boolean; sequence?: number }[]): { eventId: string; sequence: number }[] {
    const wanted = new Set(this.records.get().flatMap((record) => (
      record.conversationId === scope && record.restored && record.eventId && !this.refilled.has(record.eventId) ? [record.eventId] : []
    )));
    if (!wanted.size) return [];
    return timeline.flatMap((entry) => {
      if (!wanted.has(entry.id) || entry.kind !== 'outgoing' || entry.detailLocked || typeof entry.sequence !== 'number') return [];
      this.refilled.add(entry.id);
      return [{ eventId: entry.id, sequence: entry.sequence }];
    });
  }

  /** The attachments shown under message `entryId` of `scope`; one shared empty list when none. */
  attachmentsFor(scope: string, entryId: string): readonly SentAttachment[] {
    const exact = this.records.get().filter((record) => record.conversationId === scope
      && (record.eventId === entryId || record.requestId === entryId));
    const record = exact.length === 1 && !exact[0]?.restored ? exact[0] : undefined;
    return record?.attachments.length ? record.attachments : NO_ATTACHMENTS;
  }

  /** Drops the receipts of conversations that are gone (the desktop drops them with the conversation). */
  forget(scopes: ReadonlySet<string>): void {
    const current = this.records.get();
    const next = current.filter((record) => !scopes.has(record.conversationId));
    if (next.length !== current.length) this.update(next);
  }

  private filled(
    records: SentAttachmentRecord[], scope: string, event: ConversationEvent, request: { text: string; content: unknown[] }, ephemeral: boolean,
  ): SentAttachmentRecord[] {
    const payload = object(event.payload);
    const turnId = typeof payload.turnId === 'string' ? payload.turnId : undefined;
    const index = records.findIndex((record) => record.conversationId === scope && record.eventId === event.eventId);
    const existing = index >= 0 ? records[index] : undefined;
    // What this device sent keeps its own receipt (local thumbnails).
    if (existing && !existing.restored) return records;
    const attachments = this.withPreviews(attachmentsFromRequestContent(event.eventId, request.content));
    if (!existing && !attachments.length) return records;
    const filled: SentAttachmentRecord = {
      conversationId: scope,
      requestId: existing?.requestId ?? (typeof payload.clientRequestId === 'string' && payload.clientRequestId ? payload.clientRequestId : event.eventId),
      eventId: event.eventId,
      ...(turnId ?? existing?.turnId ? { turnId: turnId ?? existing?.turnId } : {}),
      text: request.text,
      attachments,
      ...(ephemeral ? { ephemeral: true as const } : {}),
    };
    return existing ? records.map((record, at) => (at === index ? filled : record)) : [...records, filled];
  }

  private withPreviews(attachments: SentAttachment[]): SentAttachment[] {
    return attachments.map((attachment) => {
      const local = attachment.kind === 'image' && attachment.path && !attachment.previewUrl ? this.localPreviews.get(attachment.path) : undefined;
      return local ? { ...attachment, previewUrl: local } : attachment;
    });
  }

  private update(next: SentAttachmentRecord[]): void {
    this.records.set(pruneSentAttachmentRecords(next));
    this.persist();
  }

  private persist(): void {
    if (!this.kv) return;
    const stored = storedSentAttachmentRecords(this.records.get().filter((record) => !record.ephemeral));
    void this.kv.setJson(STORAGE_KEY, stored).catch(() => undefined);
  }
}
