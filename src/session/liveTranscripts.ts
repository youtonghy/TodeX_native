import {
  LIVE_TRANSCRIPT_MAX_BYTES,
  liveTranscriptFileName,
  liveTranscriptPromptContent,
  liveTranscriptStale,
  parseLiveTranscriptLinks,
  type LiveTranscriptLink,
  type LiveTranscriptUpload,
} from '@todex/protocol/liveTranscript';
import type { PromptUploadChunkResult } from '@todex/protocol/promptUploads';
import type { PromptContentRef } from '@todex/protocol/v2';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { conversationKey, type ConversationItem } from './conversations';
import { createStore, type Store } from './store';

/** A source that moved on is re-exported after this much quiet, so a
 * streaming turn is rendered once it pauses or ends, not per delta. */
export const LIVE_TRANSCRIPT_REFRESH_DELAY_MS = 2000;

const LINKS_KEY = 'liveTranscripts.v1';

export type LiveTranscriptRefusal = 'missing' | 'self' | 'private';

export type LiveTranscriptDeps = {
  find: (backendId: string, conversationId: string) => ConversationItem | undefined;
  /** The source's newest event sequence, as current as this device knows it. */
  sourceSequence: (backendId: string, conversationId: string) => Promise<number>;
  /** The source rendered as Markdown within `maxBytes`. */
  exportMarkdown: (backendId: string, source: ConversationItem, maxBytes: number) => Promise<string>;
  /** A new upload holding `markdown`. */
  upload: (backendId: string, name: string, markdown: string) => Promise<PromptUploadChunkResult>;
  /** Replaces an upload in place (`PUT /v2/uploads?replace=true`). */
  replace: (backendId: string, upload: LiveTranscriptUpload, markdown: string) => Promise<PromptUploadChunkResult>;
  /** Whether the backend can replace uploads (`/v2/version` `uploadReplace`). */
  canReplace: (backendId: string) => boolean;
  /** Side conversations whose file is kept current in the background: the ones open here. */
  refreshable: (backendId: string, sideId: string) => boolean;
  kv?: KeyValueStore;
};

type DraftLink = { sourceConversationId: string; sourceTitle: string };

/**
 * Live transcript links of side chats (see `@todex/protocol/liveTranscript`):
 * which conversation each side conversation reads, where its Markdown file
 * is on the backend, and whether the side agent was told about it. The file
 * is refreshed before every send and, for side chats open here, shortly
 * after the source moves on. Ported from the desktop's
 * `session/liveTranscripts.ts`; a side chat here starts as a local draft, so
 * its link waits under the draft's key until the conversation exists.
 */
export class LiveTranscripts {
  /** By `conversationKey(backendId, sideConversationId)`. */
  readonly links: Store<Record<string, LiveTranscriptLink>> = createStore<Record<string, LiveTranscriptLink>>({});
  /** By `liveDraftKey(backendId, draftKey)`; memory only. */
  readonly drafts: Store<Record<string, DraftLink>> = createStore<Record<string, DraftLink>>({});
  private readonly inflight = new Map<string, Promise<LiveTranscriptLink | undefined>>();
  private readonly changed = new Set<string>();
  private readonly visibleSides = new Map<string, number>();
  private saves: Promise<void> = Promise.resolve();
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly kv: KeyValueStore;

  constructor(private readonly deps: LiveTranscriptDeps) {
    this.kv = deps.kv ?? keyValueStore;
  }

  async hydrate(): Promise<void> {
    const saved = parseLiveTranscriptLinks(await this.kv.getJson(LINKS_KEY).catch(() => null));
    // Links changed before the stored ones arrived win.
    this.links.set((current) => {
      const merged: Record<string, LiveTranscriptLink> = { ...saved };
      for (const key of this.changed) {
        if (key in current) merged[key] = current[key];
        else delete merged[key];
      }
      return merged;
    });
  }

  get(backendId: string, sideId: string): LiveTranscriptLink | undefined {
    return this.links.get()[conversationKey(backendId, sideId)];
  }

  getDraft(backendId: string, draft: string): DraftLink | undefined {
    return this.drafts.get()[liveDraftKey(backendId, draft)];
  }

  /** Links side conversation `sideId` to read `sourceId`. */
  link(backendId: string, sideId: string, sourceId: string): LiveTranscriptRefusal | null {
    const refusal = this.refuse(backendId, sourceId, sideId);
    if (refusal) return refusal;
    const current = this.get(backendId, sideId);
    if (current?.sourceConversationId === sourceId) return null;
    // A new source starts a new file: the side agent must not read another
    // conversation under a path it was told is this one.
    const source = this.deps.find(backendId, sourceId);
    this.setLink(conversationKey(backendId, sideId), { sourceConversationId: sourceId, sourceTitle: source?.title ?? '' });
    return null;
  }

  /** Links a side chat that is still a draft; {@link adopt} keeps it once the conversation exists. */
  linkDraft(backendId: string, draft: string, sourceId: string): LiveTranscriptRefusal | null {
    const refusal = this.refuse(backendId, sourceId);
    if (refusal) return refusal;
    const source = this.deps.find(backendId, sourceId);
    this.drafts.set((all) => ({ ...all, [liveDraftKey(backendId, draft)]: { sourceConversationId: sourceId, sourceTitle: source?.title ?? '' } }));
    return null;
  }

  unlinkDraft(backendId: string, draft: string): void {
    const key = liveDraftKey(backendId, draft);
    if (!(key in this.drafts.get())) return;
    this.drafts.set((all) => without(all, key));
  }

  /** The draft's link, now that its conversation `conversationId` exists. */
  adopt(backendId: string, draft: string, conversationId: string): void {
    const pending = this.getDraft(backendId, draft);
    if (!pending) return;
    this.unlinkDraft(backendId, draft);
    this.link(backendId, conversationId, pending.sourceConversationId);
  }

  unlink(backendId: string, sideId: string): void {
    const key = conversationKey(backendId, sideId);
    if (!(key in this.links.get())) return;
    this.changed.add(key);
    this.links.set((all) => without(all, key));
    this.persist();
  }

  /** A deleted conversation reads nothing any more; links reading it keep their file's last content. */
  forget(backendId: string, conversationId: string): void {
    this.unlink(backendId, conversationId);
  }

  /**
   * Brings the file of `sideId` up to date with its source (a no-op when it
   * already is). Resolves the link, or undefined without one; rejects when
   * the source cannot be exported or uploaded. One sync per side
   * conversation runs at a time; a caller during one waits for it and then
   * checks again.
   */
  async sync(backendId: string, sideId: string): Promise<LiveTranscriptLink | undefined> {
    const key = conversationKey(backendId, sideId);
    const running = this.inflight.get(key);
    if (running) await running.catch(() => undefined);
    const next = this.syncOnce(backendId, sideId).finally(() => {
      if (this.inflight.get(key) === next) this.inflight.delete(key);
    });
    this.inflight.set(key, next);
    return next;
  }

  /** Prompt items announcing the file to `sideId`'s agent, if it was not told about this path yet. */
  promptContent(backendId: string, sideId: string): PromptContentRef[] {
    return liveTranscriptPromptContent(this.get(backendId, sideId));
  }

  /** Records that the prompt naming `path` reached `sideId`'s backend. */
  announced(backendId: string, sideId: string, path: string): void {
    const link = this.get(backendId, sideId);
    if (!link || link.announcedPath === path) return;
    this.setLink(conversationKey(backendId, sideId), { ...link, announcedPath: path });
  }

  /** Marks a side chat visible on screen so background refreshes only run while the user can see it (returns a release fn). */
  watchVisible(backendId: string, sideId: string): () => void {
    const key = conversationKey(backendId, sideId);
    this.visibleSides.set(key, (this.visibleSides.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (this.visibleSides.get(key) ?? 1) - 1;
      if (next > 0) this.visibleSides.set(key, next);
      else this.visibleSides.delete(key);
    };
  }

  isVisible(backendId: string, sideId: string): boolean {
    return (this.visibleSides.get(conversationKey(backendId, sideId)) ?? 0) > 0;
  }

  /** Refreshes, after {@link LIVE_TRANSCRIPT_REFRESH_DELAY_MS} of quiet, the
   * stale files of side chats open here. */
  scheduleRefresh(): void {
    if (!Object.keys(this.links.get()).length) return;
    if (this.refreshTimer !== undefined) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.refreshNow();
    }, LIVE_TRANSCRIPT_REFRESH_DELAY_MS);
  }

  dispose(): void {
    if (this.refreshTimer !== undefined) clearTimeout(this.refreshTimer);
    this.refreshTimer = undefined;
  }

  private refreshNow(): void {
    for (const [key, link] of Object.entries(this.links.get())) {
      // Only a file the side agent may already read needs to follow; the
      // first send uploads it anyway.
      const upload = link.upload;
      if (!upload) continue;
      const sideId = key.slice(upload.backendId.length + 1);
      if (!this.deps.refreshable(upload.backendId, sideId)) continue;
      const source = this.deps.find(upload.backendId, link.sourceConversationId);
      if (!source || !liveTranscriptStale(link, source.lastSequence)) continue;
      void this.sync(upload.backendId, sideId).catch((error: unknown) => {
        console.warn('live transcript refresh failed', error instanceof Error ? error.message : error);
      });
    }
  }

  private async syncOnce(backendId: string, sideId: string): Promise<LiveTranscriptLink | undefined> {
    const key = conversationKey(backendId, sideId);
    const link = this.links.get()[key];
    if (!link) return undefined;
    const source = this.deps.find(backendId, link.sourceConversationId);
    // The source was deleted: the file keeps its last content.
    if (!source) return link;
    const sequence = await this.deps.sourceSequence(backendId, source.id);
    if (!liveTranscriptStale(link, sequence) && link.upload?.backendId === backendId) return link;
    const markdown = await this.deps.exportMarkdown(backendId, source, LIVE_TRANSCRIPT_MAX_BYTES);
    let stored: PromptUploadChunkResult | undefined;
    if (link.upload && link.upload.backendId === backendId && this.deps.canReplace(backendId)) {
      // An expired upload or a failed replace starts a new file, which the
      // next prompt announces.
      stored = await this.deps.replace(backendId, link.upload, markdown).catch(() => undefined);
    }
    stored ??= await this.deps.upload(backendId, liveTranscriptFileName(source.title || ''), markdown);
    const current = this.links.get()[key];
    // Unlinked or pointed elsewhere while the export ran.
    if (!current || current.sourceConversationId !== link.sourceConversationId) return current;
    const next: LiveTranscriptLink = {
      ...current,
      sourceTitle: source.title ?? current.sourceTitle,
      upload: { backendId, uploadId: stored.uploadId, path: stored.path, name: stored.name },
      syncedSequence: sequence,
    };
    this.setLink(key, next);
    return next;
  }

  private refuse(backendId: string, sourceId: string, sideId?: string): LiveTranscriptRefusal | null {
    if (sideId === sourceId) return 'self';
    const source = this.deps.find(backendId, sourceId);
    if (!source) return 'missing';
    const side = sideId ? this.deps.find(backendId, sideId) : undefined;
    // A private conversation's content never leaves it.
    if (source.ephemeral || side?.ephemeral) return 'private';
    return null;
  }

  private setLink(key: string, link: LiveTranscriptLink): void {
    this.changed.add(key);
    this.links.set((all) => ({ ...all, [key]: link }));
    this.persist();
  }

  private persist(): void {
    const snapshot = this.links.get();
    this.saves = this.saves
      .then(() => this.kv.setJson(LINKS_KEY, snapshot))
      .catch((error: unknown) => {
        console.warn('Failed to save live transcript links', error);
      });
  }
}

/** The key of a draft side chat's pending link in {@link LiveTranscripts.drafts}. */
export function liveDraftKey(backendId: string, draft: string): string {
  return `${backendId}\n${draft}`;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}
