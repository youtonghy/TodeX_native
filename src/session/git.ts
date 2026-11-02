import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import { t } from '../i18n';

// The Git endpoints the desktop's Git menu reads and writes (`/v2/git/*`),
// ported from its `lib/gitWorkspace.ts` and `lib/gitErrors.ts`. Responses are
// checked field by field instead of cast.

export type GitFetcher = (request: SecureRequest) => Promise<SecureResponse>;

export type GitStatusSummary = {
  repositoryPath: string;
  initialized: boolean;
  branch: string | null;
  worktreeKind: 'main' | 'linked' | null;
  changedFiles: number;
  additions: number;
  deletions: number;
  statsTruncated: boolean;
  /** Undefined when the backend predates upstream reporting. */
  upstream?: string | null;
  ahead?: number | null;
  behind?: number | null;
};

export type GitLogCommit = {
  sha: string;
  subject: string;
  authorName: string;
  /** Unix seconds. */
  authoredAt: number;
  /** null: no remote to compare with, or too many unpushed commits to tell. */
  pushed: boolean | null;
};

export type GitLogPage = { repositoryPath: string; initialized: boolean; commits: GitLogCommit[]; hasMore: boolean };

export type GitRepositoryFile = { path: string; status: string; additions?: number; deletions?: number };

export type GitRepositoryItem = {
  path: string;
  name: string;
  branch: string;
  files: GitRepositoryFile[];
  additions: number;
  deletions: number;
  initialEligible: boolean;
  error?: string;
  filesTruncated: boolean;
};

export type GitWorkspaceBranch = { name: string; current: boolean; remote: boolean; worktreePath?: string };

export type GitWorktree = {
  path: string;
  branch: string;
  current: boolean;
  main: boolean;
  locked: boolean;
  dirty: boolean;
  accessible: boolean;
};

export type GitWorkspaceSnapshot = {
  repositoryPath: string;
  initialized: boolean;
  currentBranch: string;
  branches: GitWorkspaceBranch[];
  worktrees: GitWorktree[];
  dirty: boolean;
};

export type GitPullRequestMethod = 'merge' | 'squash' | 'rebase';

export type GitPullRequest = {
  number: number;
  title: string;
  url: string;
  state: string;
  draft: boolean;
  headRef: string;
  baseRef: string;
  headSha: string;
  mergeable: string;
  mergeState: string;
  autoMergeMethod?: string;
  reviews: { approved: number; changesRequested: number; commented: number };
  checks: { passing: number; failing: number; pending: number };
};

export type GitPullRequestSnapshot = { repositoryPath: string; initialized: boolean; branch: string; pullRequest: GitPullRequest | null };

export type GitWorkspaceOperation =
  | { action: 'init' | 'push' }
  | { action: 'create-pr'; title: string; body: string; baseBranch: string; repository: string; draft: boolean }
  | { action: 'close-pr' | 'reopen-pr' | 'draft-pr' | 'ready-pr' | 'disable-pr-auto-merge' }
  | { action: 'merge-pr'; method: GitPullRequestMethod; headSha: string }
  | { action: 'enable-pr-auto-merge'; method: GitPullRequestMethod }
  | { action: 'create-branch'; branchName: string; startPoint?: string }
  | { action: 'switch-branch'; branchName: string }
  | { action: 'create-worktree'; path: string; branchName: string; startPoint?: string }
  | { action: 'remove-worktree'; path: string };

export class GitRequestError extends Error {
  constructor(message: string, readonly status: number | undefined, readonly code: string, readonly unknownOutcome: boolean) {
    super(message);
    this.name = 'GitRequestError';
  }
}

const UNCERTAIN_CODES = new Set(['GIT_PARTIAL_SUCCESS', 'GIT_COMMAND_TIMED_OUT', 'GIT_COMMAND_TIMEOUT', 'GIT_OUTCOME_UNKNOWN']);

/**
 * Whether a failed Git write may still have changed the repository, so further
 * writes wait for a fresh read (the desktop's `isUncertainGitOutcome`).
 * `GIT_COMMAND_FAILED` certainly changed nothing; partial successes, timeouts
 * and uncoded server errors are uncertain.
 */
export function isUncertainGitOutcome(failure: { status?: number; code?: string; unknownOutcome?: boolean }): boolean {
  if (failure.unknownOutcome === true) return true;
  if (failure.code === 'GIT_COMMAND_FAILED') return false;
  if (failure.code && UNCERTAIN_CODES.has(failure.code)) return true;
  return (failure.status ?? 0) >= 500;
}

/** Older backends answer a write without output with this placeholder; it reads as the UI's own "done". */
export function gitOperationOutput(output: string): string {
  return output.trim() === 'Operation completed' ? '' : output;
}

/** Only http(s) links open in the browser. */
export function externalHttpUrl(url: string | undefined): string {
  if (!url) return '';
  return /^https?:\/\/\S+$/i.test(url) ? url : '';
}

// Field readers: a missing or mistyped field takes the default.
type Json = Record<string, unknown>;
const record = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const bool = (value: unknown): boolean => value === true;
const optionalNumber = (body: Json, key: string): number | null | undefined => {
  if (!(key in body)) return undefined;
  const value = body[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};
const nullableString = (value: unknown): string | null => (typeof value === 'string' ? value : null);

function parseBody(response: SecureResponse): Json | null {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(response.body));
    return value && typeof value === 'object' && !Array.isArray(value) ? record(value) : null;
  } catch {
    return null;
  }
}

const READ_TIMEOUT_MS = 15_000;
/** The backend gives a whole write up to 120 s. */
const WRITE_TIMEOUT_MS = 125_000;

async function call(fetcher: GitFetcher, request: SecureRequest, write: boolean, signal?: AbortSignal): Promise<Json> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, write ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS);
  let response: SecureResponse;
  try {
    response = await fetcher({ ...request, signal: controller.signal });
  } catch (cause) {
    // A write that never answered may still have run.
    throw new GitRequestError(
      controller.signal.aborted ? t('git.requestAborted') : cause instanceof Error && cause.message ? cause.message : t('git.requestConnFailed'),
      undefined, controller.signal.aborted ? 'REQUEST_ABORTED' : 'NETWORK_ERROR', write,
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
  const body = parseBody(response);
  if (response.status < 200 || response.status >= 300) {
    const data = body ?? {};
    const code = str(data.code);
    throw new GitRequestError(
      str(data.message) || t('git.requestFailed', { status: response.status }),
      response.status, code,
      write && isUncertainGitOutcome({ status: response.status, code, unknownOutcome: data.unknownOutcome === true }),
    );
  }
  if (!body) throw new GitRequestError(t('git.invalidResult'), response.status, '', write);
  return body;
}

const read = (fetcher: GitFetcher, path: string, query: Record<string, string>, signal?: AbortSignal) =>
  call(fetcher, { method: 'GET', path, query, headers: { accept: 'application/json' } }, false, signal);

function parseStatus(body: Json, workspacePath: string): GitStatusSummary {
  const kind = body.worktreeKind;
  return {
    repositoryPath: str(body.repositoryPath, workspacePath),
    initialized: bool(body.initialized),
    branch: nullableString(body.branch),
    worktreeKind: kind === 'main' || kind === 'linked' ? kind : null,
    changedFiles: num(body.changedFiles),
    additions: num(body.additions),
    deletions: num(body.deletions),
    statsTruncated: bool(body.statsTruncated),
    ...('upstream' in body ? { upstream: nullableString(body.upstream) } : {}),
    ...('ahead' in body ? { ahead: optionalNumber(body, 'ahead') } : {}),
    ...('behind' in body ? { behind: optionalNumber(body, 'behind') } : {}),
  };
}

export async function readGitStatus(fetcher: GitFetcher, workspacePath: string, signal?: AbortSignal): Promise<GitStatusSummary> {
  return parseStatus(await read(fetcher, '/v2/git/status', { workspacePath }, signal), workspacePath);
}

export async function readGitScan(fetcher: GitFetcher, workspacePath: string, signal?: AbortSignal): Promise<GitRepositoryItem[]> {
  const body = await read(fetcher, '/v2/git/scan', { workspacePath }, signal);
  return list(body.repositories).map(record).map((repo) => ({
    path: str(repo.path),
    name: str(repo.name),
    branch: str(repo.branch),
    files: list(repo.files).map(record).map((file) => ({
      path: str(file.path),
      status: str(file.status),
      ...(typeof file.additions === 'number' ? { additions: file.additions } : {}),
      ...(typeof file.deletions === 'number' ? { deletions: file.deletions } : {}),
    })),
    additions: num(repo.additions),
    deletions: num(repo.deletions),
    initialEligible: bool(repo.initialEligible),
    ...(typeof repo.error === 'string' && repo.error ? { error: repo.error } : {}),
    filesTruncated: bool(repo.filesTruncated),
  })).filter((repo) => repo.path);
}

export async function readGitLog(fetcher: GitFetcher, workspacePath: string, skip: number, limit: number, signal?: AbortSignal): Promise<GitLogPage> {
  const body = await read(fetcher, '/v2/git/log', { workspacePath, skip: String(skip), limit: String(limit) }, signal);
  return {
    repositoryPath: str(body.repositoryPath, workspacePath),
    initialized: bool(body.initialized),
    commits: list(body.commits).map(record).map((commit) => ({
      sha: str(commit.sha),
      subject: str(commit.subject),
      authorName: str(commit.authorName),
      authoredAt: num(commit.authoredAt),
      pushed: typeof commit.pushed === 'boolean' ? commit.pushed : null,
    })).filter((commit) => commit.sha),
    hasMore: bool(body.hasMore),
  };
}

export async function readGitWorkspace(fetcher: GitFetcher, workspacePath: string, signal?: AbortSignal): Promise<GitWorkspaceSnapshot> {
  const body = await read(fetcher, '/v2/git/workspace', { workspacePath }, signal);
  return {
    repositoryPath: str(body.repositoryPath, workspacePath),
    initialized: bool(body.initialized),
    currentBranch: str(body.currentBranch),
    branches: list(body.branches).map(record).map((branch) => ({
      name: str(branch.name),
      current: bool(branch.current),
      remote: bool(branch.remote),
      ...(typeof branch.worktreePath === 'string' && branch.worktreePath ? { worktreePath: branch.worktreePath } : {}),
    })).filter((branch) => branch.name),
    worktrees: list(body.worktrees).map(record).map((tree) => ({
      path: str(tree.path),
      branch: str(tree.branch),
      current: bool(tree.current),
      main: bool(tree.main),
      locked: bool(tree.locked),
      dirty: bool(tree.dirty),
      accessible: bool(tree.accessible),
    })).filter((tree) => tree.path),
    dirty: bool(body.dirty),
  };
}

function parsePullRequest(value: unknown): GitPullRequest | null {
  if (!value || typeof value !== 'object') return null;
  const pr = record(value);
  const reviews = record(pr.reviews);
  const checks = record(pr.checks);
  return {
    number: num(pr.number),
    title: str(pr.title),
    url: str(pr.url),
    state: str(pr.state),
    draft: bool(pr.draft),
    headRef: str(pr.headRef),
    baseRef: str(pr.baseRef),
    headSha: str(pr.headSha),
    mergeable: str(pr.mergeable, 'unknown'),
    mergeState: str(pr.mergeState),
    ...(typeof pr.autoMergeMethod === 'string' && pr.autoMergeMethod ? { autoMergeMethod: pr.autoMergeMethod } : {}),
    reviews: { approved: num(reviews.approved), changesRequested: num(reviews.changesRequested), commented: num(reviews.commented) },
    checks: { passing: num(checks.passing), failing: num(checks.failing), pending: num(checks.pending) },
  };
}

export async function readGitPullRequest(fetcher: GitFetcher, workspacePath: string, signal?: AbortSignal): Promise<GitPullRequestSnapshot> {
  const body = await read(fetcher, '/v2/git/pull-request', { workspacePath }, signal);
  return {
    repositoryPath: str(body.repositoryPath, workspacePath),
    initialized: bool(body.initialized),
    branch: str(body.branch),
    pullRequest: parsePullRequest(body.pullRequest),
  };
}

/** Runs one of the backend's fixed operations; returns its output ('' for the UI's own "done"). */
export async function runGitOperation(fetcher: GitFetcher, workspacePath: string, operation: GitWorkspaceOperation): Promise<string> {
  const body = await call(fetcher, {
    method: 'POST',
    path: '/v2/git/operation',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ workspacePath, operation }),
  }, true);
  return gitOperationOutput(str(body.output));
}

/**
 * The backend admits two concurrent Git reads and answers 409 once a request
 * has queued for two seconds; reads retry after these delays (the desktop's `useGitOverview`).
 */
export const BUSY_RETRY_DELAYS_MS = [500, 1_500, 3_000];

export async function retryWhenBusy<T>(readOnce: () => Promise<T>, signal: AbortSignal, wait: (ms: number) => Promise<void>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await readOnce();
    } catch (cause) {
      const delay = BUSY_RETRY_DELAYS_MS[attempt];
      if (delay === undefined || signal.aborted || !(cause instanceof GitRequestError && cause.status === 409)) throw cause;
      await wait(delay);
      if (signal.aborted) throw cause;
    }
  }
}

/** The status tab shows the latest commit first and reveals this many more per expand (the desktop's `gitLogPaging`). */
export const GIT_LOG_PAGE_SIZE = 5;
export const GIT_LOG_FIRST_READ = 1 + GIT_LOG_PAGE_SIZE;

/** What the next expand reveals: `{ count }` when loaded, `{}` when more exist unloaded, null when nothing more. */
export function nextCommitReveal(loaded: number, shown: number, hasMore: boolean): { count?: number } | null {
  const remaining = loaded - Math.min(shown, loaded);
  if (remaining > 0) return { count: Math.min(GIT_LOG_PAGE_SIZE, remaining) };
  return hasMore ? {} : null;
}

/** Whether to fetch another page so a full page stays loaded beyond what is shown. */
export function shouldPrefetchCommits(loaded: number, shown: number, hasMore: boolean): boolean {
  return hasMore && loaded < Math.min(shown, loaded) + GIT_LOG_PAGE_SIZE;
}

/** Porcelain `XY` status → a one-letter badge (the desktop's `fileBadge`). */
export function gitFileBadge(status: string): { code: string; kind: 'untracked' | 'conflicted' | 'deleted' | 'added' | 'renamed' | 'modified' } {
  const xy = status.padEnd(2, ' ');
  if (xy === '??') return { code: 'U', kind: 'untracked' };
  if (xy.includes('U') || xy === 'AA' || xy === 'DD') return { code: '!', kind: 'conflicted' };
  const change = xy[0] !== ' ' ? xy[0] : xy[1];
  if (change === 'D') return { code: 'D', kind: 'deleted' };
  if (change === 'A' || change === 'C') return { code: 'A', kind: 'added' };
  if (change === 'R') return { code: 'R', kind: 'renamed' };
  return { code: 'M', kind: 'modified' };
}

export type GitRepoOption = {
  path: string;
  name: string;
  branch: string;
  changedFiles: number;
  additions: number;
  deletions: number;
  /** The repository holding the workspace path. */
  containing: boolean;
  uninitialized: boolean;
  error?: string;
};

const repoName = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() || path;

/**
 * The repositories a workspace offers and which one is selected (the
 * desktop's `useConversationGitStatus`): a stored choice while it still
 * exists, else the repository holding the workspace, else the first with
 * changes, else the first found, else the workspace path.
 */
export function gitRepoOptions(workspacePath: string, workspaceName: string, status: GitStatusSummary | null,
  repositories: readonly GitRepositoryItem[] | null, stored: string | undefined): { options: GitRepoOption[]; selected: string } {
  const pseudo = (repo: GitRepositoryItem) => repo.path === workspacePath && repo.initialEligible && repo.branch === 'UNINITIALIZED';
  const containing = status?.initialized ? status.repositoryPath : '';
  const real = (repositories ?? []).filter((repo) => !pseudo(repo));
  const changed = (repo: GitRepositoryItem) => !repo.error && (repo.files.length > 0 || repo.additions > 0 || repo.deletions > 0);
  const options: GitRepoOption[] = real.map((repo) => ({
    path: repo.path,
    name: repo.name || repoName(repo.path),
    branch: repo.branch === 'UNKNOWN' ? '' : repo.branch,
    changedFiles: repo.files.length,
    additions: repo.additions,
    deletions: repo.deletions,
    containing: repo.path === containing,
    uninitialized: false,
    ...(repo.error ? { error: repo.error } : {}),
  }));
  if (containing && !options.some((option) => option.path === containing) && status) {
    options.unshift({
      path: containing, name: repoName(containing), branch: status.branch ?? '', changedFiles: status.changedFiles,
      additions: status.additions, deletions: status.deletions, containing: true, uninitialized: false,
    });
  }
  if (!containing && (repositories ?? []).some(pseudo)) {
    options.push({ path: workspacePath, name: workspaceName || repoName(workspacePath), branch: '', changedFiles: 0, additions: 0, deletions: 0, containing: false, uninitialized: true });
  }
  options.sort((a, b) => Number(b.changedFiles > 0) - Number(a.changedFiles > 0) || a.path.localeCompare(b.path));
  const known = new Set([workspacePath, containing, ...real.map((repo) => repo.path)].filter(Boolean));
  const storedValid = stored && (repositories === null || known.has(stored)) ? stored : undefined;
  const selected = storedValid || containing || real.find(changed)?.path || real[0]?.path || workspacePath;
  return { options, selected };
}
