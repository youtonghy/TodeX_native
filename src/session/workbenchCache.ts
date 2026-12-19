import type { GitLogCommit, GitRepositoryItem, GitStatusSummary, GitWorkspaceSnapshot } from './git';
import type { GitWorkingTreeDiff, WorkspaceEntry } from './workspaceData';

export type CachedWorkspaceFile = {
  name: string;
  path: string;
  mimeType: string;
  text?: string;
  dataUrl?: string;
};

export type CachedFileDraft = {
  base: string;
  text: string;
  merged?: boolean;
};

type CacheEntry<T> = {
  value: T;
  fetchedAt: number;
};

export const WORKBENCH_FILE_TTL_MS = 30_000;
export const WORKBENCH_GIT_TTL_MS = 15_000;
const MAX_DIR_ENTRIES = 64;
const MAX_FILE_ENTRIES = 32;
const MAX_CACHED_FILE_CHARS = 512 * 1024;
const MAX_GIT_ENTRIES = 32;

function touchLru<V>(map: Map<string, V>, key: string, value: V, limit: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function readFresh<T>(map: Map<string, CacheEntry<T>>, key: string, ttlMs: number, now: number): { value: T; fresh: boolean } | null {
  const hit = map.get(key);
  if (!hit) return null;
  map.delete(key);
  map.set(key, hit);
  return { value: hit.value, fresh: now - hit.fetchedAt < ttlMs };
}

/**
 * Pure-memory short-TTL SWR cache shared by workbench tabs (`FilesPane`,
 * `GitDiffPane`, `GitPanel`, `HeaderDetailsSheet`) so reopening the phone
 * `WorkbenchSheet` or switching tabs shows recent listings, files, drafts and
 * Git snapshots immediately without redundant sealed round trips.
 */
export class WorkbenchCache {
  private readonly dirs = new Map<string, CacheEntry<WorkspaceEntry[]>>();
  private readonly files = new Map<string, CacheEntry<CachedWorkspaceFile>>();
  private readonly drafts = new Map<string, CachedFileDraft>();
  private readonly gitScans = new Map<string, CacheEntry<GitRepositoryItem[]>>();
  private readonly gitStatuses = new Map<string, CacheEntry<GitStatusSummary>>();
  private readonly gitDiffs = new Map<string, CacheEntry<GitWorkingTreeDiff>>();
  private readonly gitLogs = new Map<string, CacheEntry<{ commits: GitLogCommit[]; hasMore: boolean }>>();
  private readonly gitWorkspaces = new Map<string, CacheEntry<GitWorkspaceSnapshot>>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  private key(backendId: string, path: string): string {
    return `${backendId}\u0000${path}`;
  }

  getDir(backendId: string, dirPath: string): { value: WorkspaceEntry[]; fresh: boolean } | null {
    return readFresh(this.dirs, this.key(backendId, dirPath), WORKBENCH_FILE_TTL_MS, this.now());
  }

  setDir(backendId: string, dirPath: string, entries: WorkspaceEntry[]): void {
    touchLru(this.dirs, this.key(backendId, dirPath), { value: entries, fetchedAt: this.now() }, MAX_DIR_ENTRIES);
  }

  getFile(backendId: string, filePath: string): { value: CachedWorkspaceFile; fresh: boolean } | null {
    return readFresh(this.files, this.key(backendId, filePath), WORKBENCH_FILE_TTL_MS, this.now());
  }

  setFile(backendId: string, filePath: string, file: CachedWorkspaceFile): void {
    const size = (file.text?.length ?? 0) + (file.dataUrl?.length ?? 0);
    if (size > MAX_CACHED_FILE_CHARS) {
      this.files.delete(this.key(backendId, filePath));
      return;
    }
    touchLru(this.files, this.key(backendId, filePath), { value: file, fetchedAt: this.now() }, MAX_FILE_ENTRIES);
  }

  getDraft(backendId: string, filePath: string): CachedFileDraft | null {
    return this.drafts.get(this.key(backendId, filePath)) ?? null;
  }

  setDraft(backendId: string, filePath: string, draft: CachedFileDraft | null): void {
    const key = this.key(backendId, filePath);
    if (!draft || draft.text === draft.base) this.drafts.delete(key);
    else this.drafts.set(key, draft);
  }

  getGitScan(backendId: string, workspacePath: string): { value: GitRepositoryItem[]; fresh: boolean } | null {
    return readFresh(this.gitScans, this.key(backendId, workspacePath), WORKBENCH_GIT_TTL_MS, this.now());
  }

  setGitScan(backendId: string, workspacePath: string, repos: GitRepositoryItem[]): void {
    touchLru(this.gitScans, this.key(backendId, workspacePath), { value: repos, fetchedAt: this.now() }, MAX_GIT_ENTRIES);
  }

  getGitStatus(backendId: string, repoPath: string): { value: GitStatusSummary; fresh: boolean } | null {
    return readFresh(this.gitStatuses, this.key(backendId, repoPath), WORKBENCH_GIT_TTL_MS, this.now());
  }

  setGitStatus(backendId: string, repoPath: string, status: GitStatusSummary): void {
    touchLru(this.gitStatuses, this.key(backendId, repoPath), { value: status, fetchedAt: this.now() }, MAX_GIT_ENTRIES);
  }

  getGitDiff(backendId: string, repoPath: string): { value: GitWorkingTreeDiff; fresh: boolean } | null {
    return readFresh(this.gitDiffs, this.key(backendId, repoPath), WORKBENCH_GIT_TTL_MS, this.now());
  }

  setGitDiff(backendId: string, repoPath: string, diff: GitWorkingTreeDiff): void {
    touchLru(this.gitDiffs, this.key(backendId, repoPath), { value: diff, fetchedAt: this.now() }, MAX_GIT_ENTRIES);
  }

  getGitLog(backendId: string, repoPath: string): { value: { commits: GitLogCommit[]; hasMore: boolean }; fresh: boolean } | null {
    return readFresh(this.gitLogs, this.key(backendId, repoPath), WORKBENCH_GIT_TTL_MS, this.now());
  }

  setGitLog(backendId: string, repoPath: string, log: { commits: GitLogCommit[]; hasMore: boolean }): void {
    touchLru(this.gitLogs, this.key(backendId, repoPath), { value: log, fetchedAt: this.now() }, MAX_GIT_ENTRIES);
  }

  getGitWorkspace(backendId: string, repoPath: string): { value: GitWorkspaceSnapshot; fresh: boolean } | null {
    return readFresh(this.gitWorkspaces, this.key(backendId, repoPath), WORKBENCH_GIT_TTL_MS, this.now());
  }

  setGitWorkspace(backendId: string, repoPath: string, workspace: GitWorkspaceSnapshot): void {
    touchLru(this.gitWorkspaces, this.key(backendId, repoPath), { value: workspace, fetchedAt: this.now() }, MAX_GIT_ENTRIES);
  }

  /** Invalidates Git snapshots for a backend (or a specific repository path after a write/save). */
  invalidateGit(backendId: string, repoPath?: string): void {
    if (repoPath) {
      const target = this.key(backendId, repoPath);
      this.gitStatuses.delete(target);
      this.gitDiffs.delete(target);
      this.gitLogs.delete(target);
      this.gitWorkspaces.delete(target);
      // A scan covers the containing workspace and nested repos: clear scans for this backend.
      const prefix = `${backendId}\u0000`;
      for (const key of [...this.gitScans.keys()]) if (key.startsWith(prefix)) this.gitScans.delete(key);
      return;
    }
    const prefix = `${backendId}\u0000`;
    for (const map of [this.gitScans, this.gitStatuses, this.gitDiffs, this.gitLogs, this.gitWorkspaces] as const) {
      for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
    }
  }

  forgetBackend(backendId: string): void {
    const prefix = `${backendId}\u0000`;
    for (const map of [this.dirs, this.files, this.drafts, this.gitScans, this.gitStatuses, this.gitDiffs, this.gitLogs, this.gitWorkspaces] as const) {
      for (const key of [...map.keys()]) if (key.startsWith(prefix)) map.delete(key);
    }
  }

  clear(): void {
    this.dirs.clear();
    this.files.clear();
    this.drafts.clear();
    this.gitScans.clear();
    this.gitStatuses.clear();
    this.gitDiffs.clear();
    this.gitLogs.clear();
    this.gitWorkspaces.clear();
  }
}

export const workbenchCache = new WorkbenchCache();
