import { t } from '../i18n';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import {
  GIT_LOG_FIRST_READ, GIT_LOG_PAGE_SIZE, GitRequestError, gitRepoOptions, readGitLog, readGitPullRequest, readGitScan, readGitStatus,
  readGitWorkspace, retryWhenBusy, runGitOperation,
  type GitFetcher, type GitLogCommit, type GitPullRequestSnapshot, type GitRepoOption, type GitRepositoryItem, type GitStatusSummary,
  type GitWorkspaceOperation, type GitWorkspaceSnapshot,
} from './git';
import type { GitActionId, GitFailure } from './gitActions';
import { createStore, type Store } from './store';
import { workbenchCache, type WorkbenchCache } from './workbenchCache';

export type GitSection<T> = { data: T | null; error: string; loading: boolean };
/** `unsupported`: the backend predates `GET /v2/git/log` (404). */
export type GitCommits = { items: GitLogCommit[]; hasMore: boolean; error: string; loading: boolean; unsupported: boolean };

export type GitPanelState = {
  /** The selected repository. */
  repoPath: string;
  repoOptions: GitRepoOption[];
  /** Per-file changes of the selected repository (from the scan). */
  files: GitRepositoryItem['files'];
  filesTruncated: boolean;
  status: GitSection<GitStatusSummary>;
  commits: GitCommits;
  workspace: GitSection<GitWorkspaceSnapshot>;
  pullRequest: GitSection<GitPullRequestSnapshot>;
  /** The action running a request. */
  pending: GitActionId | null;
  /** The last write's output. */
  output: string;
  failure: GitFailure | null;
  /** A write may have changed the repository without saying so: writes wait for a fresh read. */
  outcomeUnknown: boolean;
};

const idle = { data: null, error: '', loading: false };
const idleCommits: GitCommits = { items: [], hasMore: false, error: '', loading: false, unsupported: false };

const message = (cause: unknown) => (cause instanceof Error && cause.message ? cause.message : t('git.readFailed'));

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

const CHOICES_KEY = 'git.repoChoices.v1';

/**
 * The repository picked per backend and workspace, remembered on this device
 * (the desktop keeps `selectedGitRepoByWorkspace` in its own store).
 */
export class GitRepoChoices {
  private choices: Record<string, string> | null = null;
  private loading: Promise<void> | null = null;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async get(key: string): Promise<string | undefined> {
    await this.load();
    return this.choices?.[key];
  }

  set(key: string, path: string): void {
    this.choices = { ...(this.choices ?? {}), [key]: path };
    void this.kv.setJson(CHOICES_KEY, this.choices).catch(() => {
      // Losing the choice only means the default repository next time.
    });
  }

  private load(): Promise<void> {
    this.loading ??= this.kv.getJson(CHOICES_KEY).catch(() => null).then((value) => {
      const stored: Record<string, string> = {};
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, path] of Object.entries(value)) if (typeof path === 'string') stored[key] = path;
      }
      // A choice made while reading wins.
      this.choices = { ...stored, ...(this.choices ?? {}) };
    });
    return this.loading;
  }
}

export const gitRepoChoices = new GitRepoChoices();

export type GitPanelDeps = {
  /** The backend's sealed fetch, or null while it is not connected. */
  fetcher: () => GitFetcher | null;
  choices?: Pick<GitRepoChoices, 'get' | 'set'>;
  wait?: (ms: number) => Promise<void>;
  /** Shared SWR cache across GitSheet, GitDiffPane and HeaderDetailsSheet; pass `null` in tests for isolated reads. */
  cache?: WorkbenchCache | null;
};

/**
 * What the Git menu shows and does for one workspace, ported from the
 * desktop's `GitActionsModal`, `useGitOverview` and `useConversationGitStatus`.
 * Reads run one after another (status, scan, history, branches and
 * worktrees, then the pull request, which may wait on GitHub), so the menu
 * never takes both of the backend's read slots.
 */
export class GitPanel {
  readonly state: Store<GitPanelState>;
  private controller: AbortController | null = null;
  /** Bumped by every repository change or reload; a late answer for an older one is dropped. */
  private generation = 0;
  private repositories: GitRepositoryItem[] | null = null;
  private readonly choices: Pick<GitRepoChoices, 'get' | 'set'>;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly cache: WorkbenchCache | null;
  private readonly backendId: string;

  constructor(private readonly key: string, private readonly workspacePath: string, private readonly workspaceName: string, private readonly deps: GitPanelDeps) {
    this.choices = deps.choices ?? gitRepoChoices;
    this.wait = deps.wait ?? sleep;
    this.cache = deps.cache === undefined ? workbenchCache : deps.cache;
    const colon = key.indexOf(':');
    this.backendId = colon > 0 ? key.slice(0, colon) : '';
    const cachedStatus = this.backendId ? this.cache?.getGitStatus(this.backendId, workspacePath)?.value ?? null : null;
    this.state = createStore<GitPanelState>({
      repoPath: workspacePath, repoOptions: [], files: [], filesTruncated: false,
      status: cachedStatus ? { data: cachedStatus, error: '', loading: false } : idle,
      commits: idleCommits, workspace: idle, pullRequest: idle,
      pending: null, output: '', failure: null, outcomeUnknown: false,
    });
  }

  private patch(next: Partial<GitPanelState>) {
    this.state.set((current) => ({ ...current, ...next }));
  }

  private begin(): { signal: AbortSignal; generation: number } {
    this.controller?.abort();
    this.controller = new AbortController();
    this.generation += 1;
    return { signal: this.controller.signal, generation: this.generation };
  }

  private read<T>(signal: AbortSignal, readOnce: (fetcher: GitFetcher) => Promise<T>): Promise<T> {
    const fetcher = this.deps.fetcher();
    if (!fetcher) return Promise.reject(new GitRequestError(t('git.notConnected'), undefined, 'NOT_CONNECTED', false));
    return retryWhenBusy(() => readOnce(fetcher), signal, this.wait);
  }

  /** Reads everything again: the repositories in the workspace, then the selected one's overview. */
  async load(): Promise<void> {
    const { signal, generation } = this.begin();
    // Kick off the local AsyncStorage repo-choice read in parallel with the backend status read.
    const storedPromise = this.choices.get(this.key);
    const cachedStatus = this.backendId ? this.cache?.getGitStatus(this.backendId, this.workspacePath) : null;
    this.patch({ status: cachedStatus ? { data: cachedStatus.value, error: '', loading: !cachedStatus.fresh } : { ...this.state.get().status, loading: true } });
    let containing: GitStatusSummary | null = cachedStatus?.fresh ? cachedStatus.value : null;
    if (!containing) {
      try {
        containing = await this.read(signal, (fetcher) => readGitStatus(fetcher, this.workspacePath, signal));
        if (this.backendId) this.cache?.setGitStatus(this.backendId, this.workspacePath, containing);
      } catch (cause) {
        if (signal.aborted) return;
        this.patch({ status: { data: cachedStatus?.value ?? null, error: message(cause), loading: false } });
      }
    }
    if (signal.aborted) return;
    const cachedScan = this.backendId ? this.cache?.getGitScan(this.backendId, this.workspacePath) : null;
    if (cachedScan?.fresh) {
      this.repositories = cachedScan.value;
    } else {
      try {
        this.repositories = await this.read(signal, (fetcher) => readGitScan(fetcher, this.workspacePath, signal));
        if (this.backendId) this.cache?.setGitScan(this.backendId, this.workspacePath, this.repositories);
      } catch {
        // Without the scan the menu still works on the containing repository; files stay unknown.
        this.repositories = cachedScan?.value ?? null;
      }
    }
    if (signal.aborted) return;
    const stored = await storedPromise;
    if (signal.aborted || generation !== this.generation) return;
    const { options, selected } = gitRepoOptions(this.workspacePath, this.workspaceName, containing, this.repositories, stored);
    this.patch({ repoOptions: options });
    await this.loadRepository(selected, containing, signal);
  }

  /** Picks another repository of the workspace; the actions start over for it. */
  async selectRepo(path: string): Promise<void> {
    if (path === this.state.get().repoPath) return;
    this.choices.set(this.key, path);
    const { signal } = this.begin();
    this.patch({ output: '', failure: null, outcomeUnknown: false, pending: null });
    await this.loadRepository(path, null, signal);
  }

  private async loadRepository(repoPath: string, known: GitStatusSummary | null, signal: AbortSignal): Promise<void> {
    const scanned = this.repositories?.find((repo) => repo.path === repoPath);
    const cachedStatus = this.backendId ? this.cache?.getGitStatus(this.backendId, repoPath) : null;
    const cachedLog = this.backendId ? this.cache?.getGitLog(this.backendId, repoPath) : null;
    const cachedWorkspace = this.backendId ? this.cache?.getGitWorkspace(this.backendId, repoPath) : null;
    let status = known?.repositoryPath === repoPath ? known : cachedStatus?.fresh ? cachedStatus.value : null;
    this.patch({
      repoPath,
      files: scanned && !scanned.error ? scanned.files : [],
      filesTruncated: Boolean(scanned?.filesTruncated),
      status: status ? { data: status, error: '', loading: false } : { data: cachedStatus?.value ?? null, error: '', loading: true },
      commits: cachedLog ? { items: cachedLog.value.commits, hasMore: cachedLog.value.hasMore, error: '', loading: !cachedLog.fresh, unsupported: false } : idleCommits,
      workspace: cachedWorkspace ? { data: cachedWorkspace.value, error: '', loading: !cachedWorkspace.fresh } : idle,
      pullRequest: idle,
    });
    if (!status) {
      try {
        status = await this.read(signal, (fetcher) => readGitStatus(fetcher, repoPath, signal));
        if (this.backendId) this.cache?.setGitStatus(this.backendId, repoPath, status);
        if (signal.aborted) return;
        this.patch({ status: { data: status, error: '', loading: false } });
      } catch (cause) {
        if (!signal.aborted) this.patch({ status: { data: cachedStatus?.value ?? null, error: message(cause), loading: false } });
        return;
      }
    }
    if (!status.initialized) return;
    if (!cachedLog?.fresh) {
      this.patch({ commits: { ...this.state.get().commits, loading: true } });
      try {
        const page = await this.read(signal, (fetcher) => readGitLog(fetcher, repoPath, 0, GIT_LOG_FIRST_READ, signal));
        if (this.backendId) this.cache?.setGitLog(this.backendId, repoPath, page);
        if (signal.aborted) return;
        this.patch({ commits: { items: page.commits, hasMore: page.hasMore, error: '', loading: false, unsupported: false } });
      } catch (cause) {
        if (signal.aborted) return;
        this.patch({ commits: cause instanceof GitRequestError && cause.status === 404 ? { ...idleCommits, unsupported: true } : { ...idleCommits, error: message(cause) } });
      }
    }
    if (!cachedWorkspace?.fresh) await this.readWorkspace(signal);
    await this.readPullRequest(signal);
  }

  private async readWorkspace(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return false;
    const repoPath = this.state.get().repoPath;
    this.patch({ workspace: { ...this.state.get().workspace, loading: true } });
    try {
      const data = await this.read(signal, (fetcher) => readGitWorkspace(fetcher, repoPath, signal));
      if (this.backendId) this.cache?.setGitWorkspace(this.backendId, repoPath, data);
      if (signal.aborted) return false;
      this.patch({ workspace: { data, error: '', loading: false } });
      return true;
    } catch (cause) {
      if (!signal.aborted) this.patch({ workspace: { data: this.state.get().workspace.data, error: message(cause), loading: false } });
      return false;
    }
  }

  private async readPullRequest(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return false;
    const repoPath = this.state.get().repoPath;
    this.patch({ pullRequest: { ...this.state.get().pullRequest, loading: true } });
    try {
      const data = await this.read(signal, (fetcher) => readGitPullRequest(fetcher, repoPath, signal));
      if (signal.aborted) return false;
      this.patch({ pullRequest: { data, error: '', loading: false } });
      return true;
    } catch (cause) {
      if (!signal.aborted) this.patch({ pullRequest: { data: this.state.get().pullRequest.data, error: message(cause), loading: false } });
      return false;
    }
  }

  /** Loads the next page of older commits. */
  async loadMoreCommits(): Promise<void> {
    const current = this.state.get().commits;
    const signal = this.controller?.signal;
    if (!signal || current.loading || !current.hasMore) return;
    const repoPath = this.state.get().repoPath;
    this.patch({ commits: { ...current, loading: true, error: '' } });
    try {
      const page = await this.read(signal, (fetcher) => readGitLog(fetcher, repoPath, current.items.length, GIT_LOG_PAGE_SIZE, signal));
      if (signal.aborted) return;
      const latest = this.state.get().commits;
      this.patch({ commits: { ...latest, items: [...latest.items, ...page.commits], hasMore: page.hasMore, loading: false } });
    } catch (cause) {
      if (!signal.aborted) this.patch({ commits: { ...this.state.get().commits, loading: false, error: message(cause) } });
    }
  }

  /** Clears an action view's output and failure (entering or leaving a view). */
  resetAction(): void {
    this.patch({ output: '', failure: null });
  }

  /**
   * Refreshes what an action view shows (branches and worktrees, or the pull
   * request); a successful read ends an unknown outcome, as on the desktop.
   */
  async refresh(target: 'workspace' | 'pullRequest'): Promise<void> {
    const signal = this.controller?.signal;
    if (!signal || this.state.get().pending) return;
    const ok = target === 'workspace' ? await this.readWorkspace(signal) : await this.readPullRequest(signal);
    if (ok) this.patch({ outcomeUnknown: false });
  }

  /**
   * Runs a fixed operation, then reads what it changed. Refused while another
   * runs, while an earlier outcome is unknown, or while `blocked` (the
   * conversation is running). A failure is kept for "hand to agent".
   */
  async run(id: GitActionId, operation: GitWorkspaceOperation, then: 'workspace' | 'pullRequest', blocked: boolean): Promise<boolean> {
    const state = this.state.get();
    const signal = this.controller?.signal;
    const fetcher = this.deps.fetcher();
    if (!signal || !fetcher || state.pending || state.outcomeUnknown || blocked) return false;
    const generation = this.generation;
    this.patch({ pending: id, output: '', failure: null });
    try {
      const output = await runGitOperation(fetcher, state.repoPath, operation);
      if (generation !== this.generation) return false;
      this.patch({ output: output || t('git.operationDone') });
    } catch (cause) {
      if (generation !== this.generation) return false;
      const error = message(cause);
      const unknown = cause instanceof GitRequestError && cause.unknownOutcome;
      this.patch({ pending: null, failure: { id, operation, error, unknown }, outcomeUnknown: unknown });
      return false;
    }
    this.patch({ pending: null });
    if (this.backendId) this.cache?.invalidateGit(this.backendId, state.repoPath);
    if (then === 'workspace') await this.readWorkspace(signal);
    else await this.readPullRequest(signal);
    return true;
  }

  dispose(): void {
    this.controller?.abort();
    this.controller = null;
    this.generation += 1;
  }
}
