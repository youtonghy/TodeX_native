import {
  PROMPT_IMAGE_BUDGET_BYTES,
  PROMPT_IMAGE_MIME_TYPES,
  PROMPT_UPLOAD_CHUNK_BYTES,
  PROMPT_UPLOAD_MAX_BYTES,
  isPromptUploadUnsupported,
  uploadedPromptContent,
  type PromptUploadChunkResult,
} from '@todex/protocol/promptUploads';
import type { PromptContentRef, V2ApiClient } from '@todex/protocol/v2';
import { t } from '../i18n';
import { createStore, type Store } from './store';

/** Attachments one prompt may carry (the desktop's `MAX_COMPOSER_ATTACHMENTS`). */
export const MAX_COMPOSER_ATTACHMENTS = 8;

/** A picked, pasted or generated file, read a range at a time so large files never sit in memory whole. */
export type AttachmentSource = {
  name: string;
  mimeType: string;
  size: number;
  /** Local URI for an image preview. */
  previewUri?: string;
  read: (offset: number, length: number) => Promise<Uint8Array>;
  /** The whole file as base64, for an inline image when the backend predates uploads. */
  base64?: () => Promise<string>;
};

export type ComposerAttachment = {
  id: string;
  /** `reference`: text quoted from a reply, sent inline as the desktop's `[引用: …]` block; nothing is uploaded. */
  kind: 'image' | 'file' | 'reference';
  name: string;
  mimeType: string;
  sizeBytes: number;
  previewUri?: string;
  state: 'uploading' | 'uploaded' | 'failed';
  error?: string;
  /** Where the backend stored it. */
  uploaded?: PromptUploadChunkResult;
  /** An image sent inline because the backend cannot take uploads. */
  inline?: { data: string; mimeType: string };
  /** A reference's text. */
  textContent?: string;
  /** The reply a reference was quoted from (its timeline entry id), for "Jump to message". */
  messageId?: string;
  /** True when created by pasting long text directly into the composer (offers "Expand into message"). */
  pasted?: boolean;
};

/** Text files the preview reads and edits, at most this large (the desktop's `MAX_COMPOSER_TEXT_BYTES`). */
export const MAX_COMPOSER_TEXT_BYTES = 512 * 1024;

/** Whether a file reads as text (the desktop's `isTextFile`). */
export function isTextFile(name: string, mimeType: string): boolean {
  return mimeType.startsWith('text/') || /\.(md|mdx|txt|json|ya?ml|toml|csv|tsv|tsx?|jsx?|css|html?|xml|svg|sh|py|rs|go|java|kt|swift)$/i.test(name);
}

/** A quote's prompt item (the desktop's `attachmentTextBlock` for a reference without a path). */
export function referenceTextBlock(name: string, text: string): string {
  return text ? `[引用: ${name}]\nContent:\n${text}` : `[引用: ${name}]`;
}

const byteLength = (text: string) => new TextEncoder().encode(text).length;

/** A text held in memory as an attachment source. */
function memorySource(name: string, mimeType: string, text: string): AttachmentSource {
  const bytes = new TextEncoder().encode(text);
  return { name, mimeType, size: bytes.length, read: async (offset, length) => bytes.slice(offset, offset + length) };
}

export type UploadApi = Pick<V2ApiClient, 'uploadPromptChunk'>;

/**
 * Uploads a composer attachment (`PUT /v2/uploads`) in raw chunks; ported from
 * the desktop's `uploadPromptFile`. `privateConversationId`: a private
 * conversation's files go to its private folder, deleted with it.
 */
export async function uploadPromptFile(api: UploadApi, source: AttachmentSource, privateConversationId?: string): Promise<PromptUploadChunkResult> {
  if (source.size > PROMPT_UPLOAD_MAX_BYTES) throw new Error(t('chat.uploadTooLarge', { name: source.name }));
  let offset = 0;
  let result: PromptUploadChunkResult | undefined;
  do {
    const length = Math.min(PROMPT_UPLOAD_CHUNK_BYTES, source.size - offset);
    const bytes = await source.read(offset, length);
    result = await api.uploadPromptChunk(source.name, offset, bytes, result?.uploadId, undefined, privateConversationId);
    offset += length;
  } while (offset < source.size);
  return result;
}

/** `base`, or `base 2`, `base 3`… so attachment names stay distinct (the desktop's `uniqueAttachmentName`). */
export function uniqueAttachmentName(base: string, taken: readonly string[]): string {
  const names = new Set(taken);
  let name = base;
  for (let index = 2; names.has(name); index += 1) name = `${base} ${index}`;
  return name;
}

const isImage = (mimeType: string) => mimeType.toLowerCase().startsWith('image/');
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

let nextId = 0;

/**
 * The composer's attachments: each uploads as soon as it is added, a failed
 * one can be retried, and the prompt names the uploaded paths. Kept in
 * memory only, as on the desktop.
 */
export class ComposerAttachments {
  readonly items: Store<ComposerAttachment[]> = createStore<ComposerAttachment[]>([]);
  private readonly sources = new Map<string, AttachmentSource>();

  /** `privateConversation`: the id of the private conversation the files go with, if the composer belongs to one. */
  constructor(private readonly api: () => UploadApi | null, private readonly privateConversation: () => string | undefined = () => undefined) {}

  /** Adds and starts uploading; returns why it was refused, if it was. */
  add(source: AttachmentSource, options?: { pasted?: boolean }): string | null {
    const items = this.items.get();
    if (items.length >= MAX_COMPOSER_ATTACHMENTS) return t('chat.maxAttachments', { max: MAX_COMPOSER_ATTACHMENTS });
    if (source.size > PROMPT_UPLOAD_MAX_BYTES) return t('chat.uploadTooLarge', { name: source.name });
    nextId += 1;
    const id = `attachment-${nextId}`;
    const name = uniqueAttachmentName(source.name, items.map((item) => item.name));
    const named = { ...source, name };
    this.sources.set(id, named);
    this.items.set([...items, {
      id, kind: isImage(source.mimeType) ? 'image' : 'file', name, mimeType: source.mimeType,
      sizeBytes: source.size, previewUri: source.previewUri, state: 'uploading',
      ...(options?.pasted ? { pasted: true } : {}),
    }]);
    void this.upload(id, named);
    return null;
  }

  /**
   * Adds text quoted from a reply as a reference (the desktop's "Add to
   * conversation" on a selection): named `base`, kept distinct, sent inline.
   * Returns why it was refused, if it was.
   */
  addReference(base: string, text: string, messageId?: string): string | null {
    const items = this.items.get();
    if (items.length >= MAX_COMPOSER_ATTACHMENTS) return t('chat.maxAttachments', { max: MAX_COMPOSER_ATTACHMENTS });
    nextId += 1;
    const name = uniqueAttachmentName(base, items.map((item) => item.name));
    this.items.set([...items, {
      id: `attachment-${nextId}`, kind: 'reference', name, mimeType: 'text/plain', sizeBytes: byteLength(text),
      state: 'uploaded', textContent: text, ...(messageId ? { messageId } : {}),
    }]);
    return null;
  }

  /**
   * The text a preview shows (and may edit): a reference's own, or a text
   * file's read back from its source while small enough; `null` for images,
   * binary or larger files, and bytes that are not UTF-8.
   */
  async readText(id: string): Promise<string | null> {
    const item = this.find(id);
    if (!item || item.kind === 'image') return null;
    if (item.kind === 'reference') return item.textContent ?? '';
    const source = this.sources.get(id);
    if (!source || !isTextFile(item.name, item.mimeType) || source.size > MAX_COMPOSER_TEXT_BYTES) return null;
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(await source.read(0, source.size));
    } catch {
      return null;
    }
  }

  /**
   * Saves a preview's edit (the desktop's `saveAttachmentText`): a reference
   * takes the new text; a file is uploaded again with it, under its name.
   */
  saveText(id: string, text: string): void {
    const item = this.find(id);
    if (!item || item.kind === 'image') return;
    if (item.kind === 'reference') {
      this.patch(id, { textContent: text, sizeBytes: byteLength(text) });
      return;
    }
    const source = memorySource(item.name, item.mimeType || 'text/plain', text);
    this.sources.set(id, source);
    this.patch(id, { state: 'uploading', error: undefined, uploaded: undefined, inline: undefined, sizeBytes: source.size });
    void this.upload(id, source);
  }

  retry(id: string): void {
    const source = this.sources.get(id);
    if (!source || this.find(id)?.state !== 'failed') return;
    this.patch(id, { state: 'uploading', error: undefined });
    void this.upload(id, source);
  }

  remove(id: string): void {
    this.sources.delete(id);
    this.items.set((items) => items.filter((item) => item.id !== id));
  }

  clear(): void {
    this.sources.clear();
    this.items.set([]);
  }

  /** Why the prompt cannot go yet: an upload is still running or has failed. */
  blocker(): string | null {
    const items = this.items.get();
    if (items.some((item) => item.state === 'uploading')) return t('chat.uploadPending');
    const failed = items.find((item) => item.state === 'failed');
    return failed ? t('chat.uploadFailedTap', { name: failed.name }) : null;
  }

  /** The prompt's content items; uploaded images go as images while they fit the per-prompt budget. */
  content(): PromptContentRef[] {
    const budget = { used: 0 };
    return this.items.get().flatMap((item): PromptContentRef[] => {
      if (item.kind === 'reference') return [{ type: 'text', text: referenceTextBlock(item.name, item.textContent ?? '') }];
      if (item.uploaded) return [uploadedPromptContent(item.uploaded, budget)];
      if (item.inline) return [{ type: 'image', ...item.inline }];
      return [];
    });
  }

  private find(id: string): ComposerAttachment | undefined {
    return this.items.get().find((item) => item.id === id);
  }

  private patch(id: string, patch: Partial<ComposerAttachment>): void {
    this.items.set((items) => items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  /** Uploads `source`; a later source of the same attachment (an edit, a removal) makes its result moot. */
  private async upload(id: string, source: AttachmentSource): Promise<void> {
    const api = this.api();
    if (!api) {
      this.patch(id, { state: 'failed', error: t('history.notConnected') });
      return;
    }
    try {
      const uploaded = await uploadPromptFile(api, source, this.privateConversation());
      if (this.sources.get(id) === source) this.patch(id, { state: 'uploaded', uploaded, sizeBytes: uploaded.sizeBytes });
    } catch (error) {
      if (this.sources.get(id) !== source) return;
      if (isPromptUploadUnsupported(error)) {
        await this.inlineFallback(id, source);
        return;
      }
      this.patch(id, { state: 'failed', error: errorText(error) });
    }
  }

  /** A backend without `/v2/uploads` still takes a supported image inline (the desktop's fallback); anything else fails. */
  private async inlineFallback(id: string, source: AttachmentSource): Promise<void> {
    const mimeType = source.mimeType.toLowerCase();
    if (!source.base64 || !PROMPT_IMAGE_MIME_TYPES.includes(mimeType) || source.size > PROMPT_IMAGE_BUDGET_BYTES) {
      this.patch(id, { state: 'failed', error: t('chat.uploadUnsupported') });
      return;
    }
    try {
      const data = await source.base64();
      if (this.sources.get(id) === source) this.patch(id, { state: 'uploaded', inline: { data, mimeType } });
    } catch (error) {
      if (this.sources.get(id) === source) this.patch(id, { state: 'failed', error: errorText(error) });
    }
  }
}

/**
 * Text a single input change inserted (a paste), with the text around it.
 * React Native reports only the new value, so the insertion is what lies
 * between the unchanged prefix and suffix.
 */
export function insertion(previous: string, next: string): { before: string; inserted: string; after: string } | null {
  if (next.length <= previous.length) return null;
  let start = 0;
  while (start < previous.length && previous[start] === next[start]) start += 1;
  let end = 0;
  while (end < previous.length - start && previous[previous.length - 1 - end] === next[next.length - 1 - end]) end += 1;
  return { before: next.slice(0, start), inserted: next.slice(start, next.length - end), after: next.slice(next.length - end) };
}
