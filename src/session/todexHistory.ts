import { isNotFoundError } from '@todex/protocol/ssh';
import type {
  ConversationStorageEntry,
  HistoryCleanupPolicy,
  HistoryCleanupPolicyResponse,
  HistoryCleanupResult,
  V2ApiClient,
} from '@todex/protocol/v2';
import { t } from '../i18n';
import { cleanupNotices, hasThreshold, nextPolicy, type CleanupLabels, type CleanupNotice, type SessionSort } from './nativeHistory';
import { createStore, type Store } from './store';

/*
 * TodeX's own conversation history on one backend, ported from the desktop's
 * `components/cleanup/TodexHistoryCleanup.tsx` (with `purgeConversations` /
 * `forgetDeletedConversations` of its `useTodeXSession`): the disk usage of
 * each conversation, the backend's automatic cleanup policy, and manual
 * cleanup of picked conversations. Deletion is permanent. Running ones (and
 * those waiting on a permission) are locked; private conversations are never
 * listed nor sent. Pinned and archived conversations are not protected: pins
 * live on each device, and the backend does not know them.
 */

export type TodexHistoryApi = Pick<
  V2ApiClient,
  'getHistoryStorage' | 'cleanupConversations' | 'getHistoryCleanupPolicy' | 'updateHistoryCleanupPolicy' | 'runHistoryCleanupPolicy'
>;

/** The backend takes at most this many ids per cleanup request (`POST /v2/history/cleanup`). */
export const CLEANUP_BATCH = 500;

const LABELS: CleanupLabels = { cleaned: 'cleanup.cleaned', skipped: 'cleanup.skipped' };

/** Running or waiting on a permission: the backend refuses to delete them (the desktop's `ACTIVE_STATUSES`). */
export const isActiveEntry = (entry: Pick<ConversationStorageEntry, 'status'>) => entry.status === 'running' || entry.status === 'waiting_permission';

/** `ids` in slices the backend accepts, in order and without repeats. */
export function cleanupBatches(ids: readonly string[], size = CLEANUP_BATCH): string[][] {
  const unique = [...new Set(ids)];
  const batches: string[][] = [];
  for (let index = 0; index < unique.length; index += size) batches.push(unique.slice(index, index + size));
  return batches;
}

/** The rows shown for a search (title or workspace) and sort. */
export function visibleEntries(
  entries: readonly ConversationStorageEntry[],
  titleOf: (entry: ConversationStorageEntry) => string,
  query: string,
  sort: SessionSort,
): ConversationStorageEntry[] {
  const needle = query.trim().toLowerCase();
  const filtered = needle ? entries.filter((entry) => `${titleOf(entry)} ${entry.workspace}`.toLowerCase().includes(needle)) : entries;
  const time = (entry: ConversationStorageEntry) => Date.parse(entry.updatedAt) || 0;
  return [...filtered].sort((a, b) => (sort === 'largest' ? b.bytes - a.bytes : sort === 'newest' ? time(b) - time(a) : time(a) - time(b)));
}

/** The selected conversations that can be cleaned: still listed and not running. */
export function chosenEntries(entries: readonly ConversationStorageEntry[], selected: ReadonlySet<string>): ConversationStorageEntry[] {
  return entries.filter((entry) => selected.has(entry.id) && !isActiveEntry(entry));
}

export type TodexHistoryState = {
  /** Without private conversations. */
  entries: ConversationStorageEntry[];
  totalBytes: number;
  measuredAt: string;
  /** Undefined until read; null on a backend without the policy routes. */
  policy?: HistoryCleanupPolicyResponse | null;
  loading: boolean;
  /** The backend predates `/v2/history/*` (404): update it. */
  unsupported: boolean;
  busy?: 'policy' | 'run' | 'clean';
};

export type TodexHistoryDeps = {
  api: () => TodexHistoryApi | null;
  /** Drops what this device holds of conversations the backend deleted. */
  forget: (ids: readonly string[]) => void;
  /** A private conversation the conversation list knows of (beyond the manifest's own `ephemeral`). */
  isPrivate?: (id: string) => boolean;
  notify: (notice: CleanupNotice) => void;
};

const emptyResult = (): HistoryCleanupResult => ({ deleted: [], skipped: [], freedBytes: 0 });

/** One backend's TodeX conversation history. A read that lands after a newer one, or after `dispose`, is dropped. */
export class TodexHistory {
  readonly state: Store<TodexHistoryState> = createStore<TodexHistoryState>({ entries: [], totalBytes: 0, measuredAt: '', loading: true, unsupported: false });
  private generation = 0;

  constructor(private readonly deps: TodexHistoryDeps) {}

  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const api = this.deps.api();
    if (!api) return;
    this.patch({ loading: true });
    try {
      const [storage, policy] = await Promise.all([
        api.getHistoryStorage(),
        api.getHistoryCleanupPolicy().catch((error: unknown) => {
          if (isNotFoundError(error)) return null;
          throw error;
        }),
      ]);
      if (generation !== this.generation) return;
      this.patch({
        entries: storage.conversations.filter((entry) => !this.isPrivate(entry)),
        totalBytes: storage.totalBytes,
        measuredAt: storage.measuredAt,
        policy,
        unsupported: false,
      });
    } catch (error) {
      if (generation !== this.generation) return;
      if (isNotFoundError(error)) this.patch({ unsupported: true, entries: [], policy: null });
      else this.fail(error, 'cleanup.readFailed');
    } finally {
      if (generation === this.generation) this.patch({ loading: false });
    }
  }

  /** Saves a policy change; false when nothing was saved. */
  async savePolicy(patch: Partial<HistoryCleanupPolicy>): Promise<boolean> {
    const current = this.state.get().policy?.policy;
    const api = this.deps.api();
    if (!current || !api || this.state.get().busy) return false;
    this.patch({ busy: 'policy' });
    try {
      this.patch({ policy: await api.updateHistoryCleanupPolicy(nextPolicy(current, patch)) });
      return true;
    } catch (error) {
      this.fail(error, 'cleanup.policySaveFailed');
      return false;
    } finally {
      this.patch({ busy: undefined });
    }
  }

  /** Runs the saved policy now, enabled or not (the caller asked first). */
  async runPolicy(): Promise<boolean> {
    const api = this.deps.api();
    if (!api || !hasThreshold(this.state.get().policy?.policy) || this.state.get().busy) return false;
    this.patch({ busy: 'run' });
    try {
      const result = await api.runHistoryCleanupPolicy();
      this.deps.forget(result.deleted);
      this.report(result);
      this.patch({ busy: undefined });
      await this.refresh();
      return true;
    } catch (error) {
      this.fail(error, 'cleanup.cleanFailed');
      return false;
    } finally {
      this.patch({ busy: undefined });
    }
  }

  /**
   * Deletes the given conversations for good, at most `CLEANUP_BATCH` per
   * request; running, private or unknown ones are never sent. Each batch's
   * deletions are forgotten as it lands, so a later failing batch keeps them.
   */
  async clean(ids: readonly string[]): Promise<boolean> {
    const api = this.deps.api();
    const conversationIds = chosenEntries(this.state.get().entries, new Set(ids)).filter((entry) => !this.isPrivate(entry)).map((entry) => entry.id);
    if (!api || !conversationIds.length || this.state.get().busy) return false;
    this.patch({ busy: 'clean' });
    const total = emptyResult();
    let failure: unknown;
    for (const batch of cleanupBatches(conversationIds)) {
      try {
        const result = await api.cleanupConversations(batch);
        this.deps.forget(result.deleted);
        total.deleted.push(...result.deleted);
        total.skipped.push(...result.skipped);
        total.freedBytes += result.freedBytes;
      } catch (error) {
        failure = error;
        break;
      }
    }
    if (failure === undefined || total.deleted.length || total.skipped.length) this.report(total);
    if (failure !== undefined) this.fail(failure, 'cleanup.cleanFailed');
    this.patch({ busy: undefined });
    await this.refresh();
    return failure === undefined;
  }

  dispose(): void {
    this.generation += 1;
  }

  private isPrivate(entry: ConversationStorageEntry): boolean {
    return entry.ephemeral === true || (this.deps.isPrivate?.(entry.id) ?? false);
  }

  private report(result: HistoryCleanupResult): void {
    for (const notice of cleanupNotices(result, LABELS)) this.deps.notify(notice);
  }

  private fail(error: unknown, fallback: 'cleanup.readFailed' | 'cleanup.policySaveFailed' | 'cleanup.cleanFailed'): void {
    this.deps.notify({ status: 'danger', title: error instanceof Error && error.message ? error.message : t(fallback) });
  }

  private patch(patch: Partial<TodexHistoryState>): void {
    this.state.set((state) => ({ ...state, ...patch }));
  }
}
