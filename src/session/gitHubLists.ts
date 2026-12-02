import { t } from '../i18n';
import {
  GitRequestError, readGitHubList, retryWhenBusy,
  type GitFetcher, type GitHubListItem, type GitHubListKind, type GitHubListState,
} from './git';
import { createStore, type Store } from './store';

// One GitHub list of the Git sheet's tabs (pull requests, issues or Actions
// runs), ported from the desktop's `useGitHubList`: the first page loads the
// first time its tab shows and stays until the repository, the filter or a
// refresh asks for another; nothing polls.

export type GitHubListFilterInput = { state?: GitHubListState; branch?: string; headSha?: string };

export type GitHubListView<K extends GitHubListKind> = {
  items: GitHubListItem<K>[];
  /** `host/owner/repo`. */
  repository: string;
  branch: string;
  /** null until the first page answered. */
  initialized: boolean | null;
  cursor: string | undefined;
  loading: boolean;
  loadingMore: boolean;
  error: string;
  /** The backend predates the list endpoints (404). */
  unsupported: boolean;
};

export type GitHubListDeps = {
  /** The backend's sealed fetch, or null while it is not connected. */
  fetcher: () => GitFetcher | null;
  wait?: (ms: number) => Promise<void>;
};

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

function emptyView<K extends GitHubListKind>(): GitHubListView<K> {
  return { items: [], repository: '', branch: '', initialized: null, cursor: undefined, loading: false, loadingMore: false, error: '', unsupported: false };
}

const message = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : t('git.readFailed'));

function itemKey(item: GitHubListItem<GitHubListKind>): number {
  return 'id' in item ? item.id : item.number;
}

/**
 * A tab's count, only from a fully loaded open list: no request is made just
 * for a badge (the desktop's `loadedOpenCount`).
 */
export function loadedOpenCount(view: GitHubListView<GitHubListKind>, state: GitHubListState): number | undefined {
  return state === 'open' && view.initialized && !view.cursor && view.items.length ? view.items.length : undefined;
}

export class GitHubList<K extends GitHubListKind> {
  readonly state: Store<GitHubListView<K>>;
  private controller: AbortController | null = null;
  /** The list shown: repository, kind and filter. */
  private identity = '';
  private repoPath = '';
  private filter: GitHubListFilterInput = {};
  /** The identity whose first page answered (or failed): showing it again reads nothing. */
  private settled = '';
  private readonly wait: (ms: number) => Promise<void>;

  constructor(private readonly kind: K, private readonly deps: GitHubListDeps) {
    this.wait = deps.wait ?? sleep;
    this.state = createStore<GitHubListView<K>>(emptyView<K>());
  }

  /**
   * Shows the list of `repoPath` with `filter`: reads its first page unless
   * that list is loaded or loading. Another repository or filter drops what
   * the previous one showed.
   */
  show(repoPath: string, filter: GitHubListFilterInput): void {
    const identity = JSON.stringify([repoPath, this.kind, filter.state ?? '', filter.branch ?? '', filter.headSha ?? '']);
    if (identity === this.identity && (this.settled === identity || this.state.get().loading)) return;
    if (identity !== this.identity) {
      this.identity = identity;
      this.repoPath = repoPath;
      this.filter = { ...filter };
      this.settled = '';
      this.state.set(emptyView<K>());
    }
    void this.loadFirst();
  }

  /** Reads the shown list's first page again, keeping its items until the answer. */
  refresh(): void {
    if (!this.identity) return;
    this.settled = '';
    void this.loadFirst();
  }

  private async loadFirst(): Promise<void> {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    const identity = this.identity;
    this.state.set((current) => ({ ...current, loading: true, loadingMore: false, error: '' }));
    const fetcher = this.deps.fetcher();
    try {
      if (!fetcher) throw new GitRequestError(t('git.notConnected'), undefined, 'NOT_CONNECTED', false);
      const page = await retryWhenBusy(() => readGitHubList(fetcher, this.repoPath, this.kind, this.filter, signal), signal, this.wait);
      if (signal.aborted || identity !== this.identity) return;
      this.settled = identity;
      this.state.set({
        items: page.items, repository: page.repository, branch: page.branch, initialized: page.initialized,
        cursor: page.nextCursor, loading: false, loadingMore: false, error: '', unsupported: false,
      });
    } catch (cause) {
      if (signal.aborted || identity !== this.identity) return;
      this.settled = identity;
      const unsupported = cause instanceof GitRequestError && cause.status === 404;
      this.state.set((current) => ({ ...current, loading: false, error: unsupported ? '' : message(cause), unsupported }));
    }
  }

  /** Appends the next page, leaving out items already shown (a page may shift while paging). */
  async loadMore(): Promise<void> {
    const current = this.state.get();
    const controller = this.controller;
    const fetcher = this.deps.fetcher();
    if (!controller || !fetcher || current.loading || current.loadingMore || !current.cursor) return;
    const { signal } = controller;
    const identity = this.identity;
    const cursor = current.cursor;
    this.state.set({ ...current, loadingMore: true, error: '' });
    try {
      const page = await retryWhenBusy(() => readGitHubList(fetcher, this.repoPath, this.kind, { ...this.filter, cursor }, signal), signal, this.wait);
      if (signal.aborted || identity !== this.identity) return;
      this.state.set((latest) => {
        const seen = new Set(latest.items.map(itemKey));
        return { ...latest, items: [...latest.items, ...page.items.filter((item) => !seen.has(itemKey(item)))], cursor: page.nextCursor, loadingMore: false };
      });
    } catch (cause) {
      if (!signal.aborted && identity === this.identity) this.state.set((latest) => ({ ...latest, loadingMore: false, error: message(cause) }));
    }
  }

  dispose(): void {
    this.controller?.abort();
    this.controller = null;
    this.identity = '';
  }
}
