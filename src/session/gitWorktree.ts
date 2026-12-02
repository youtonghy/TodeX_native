import type { WorkspaceRecord } from '@todex/protocol/todex';
import { t } from '../i18n';
import { listedConversation, NONE_WORKSPACE_ID, type BackendConversations } from './conversations';
import { folderName } from './workspaces';

// "Switch worktree" and a created worktree (the desktop's `openGitWorktree`
// in `useTodeXSession`): the worktree opens as a workspace of its own on the
// same backend. A workspace already on that path is reused and its latest
// conversation opened; else the workspace is added and a new conversation
// started there. The source conversation stays where it is.

/** Where the worktree opens: a conversation, or a new one's draft when `conversationId` is null. */
export type WorktreeTarget = { workspaceId: string; conversationId: string | null };

export type WorktreeOpenerDeps = {
  list: {
    data: (backendId: string) => BackendConversations;
    /** Reads the backend's list again (workspaces included). */
    refresh: (backendId: string) => Promise<void>;
  };
  editor: {
    snapshot: (backendId: string) => Promise<{ records: WorkspaceRecord[] }>;
    create: (backendId: string, input: { name: string; path: string }) => Promise<void>;
  };
};

/** Paths compare without trailing separators (the desktop's `pathKey`). */
export const worktreePathKey = (path: string) => path.replace(/[\\/]+$/, '') || '/';

/** An absolute POSIX, drive or UNC path without NUL; anything else is refused before reaching the backend. */
export function validWorktreePath(path: string): boolean {
  const target = path.trim();
  return Boolean(target) && !target.includes('\0') && /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(target);
}

/** The newest listed conversation of the workspace (children, archived and private ones left out). */
function latestConversation(data: BackendConversations, workspaceId: string): string | null {
  let latest: { id: string; updatedAt: number } | null = null;
  for (const item of data.conversations) {
    if (item.workspaceId !== workspaceId || item.ephemeral || !listedConversation(item)) continue;
    if (!latest || item.updatedAt > latest.updatedAt) latest = item;
  }
  return latest?.id ?? null;
}

function listedWorkspace(data: BackendConversations, path: string): string | null {
  const key = worktreePathKey(path);
  return data.workspaces.find((workspace) => workspace.id !== NONE_WORKSPACE_ID && workspace.path && worktreePathKey(workspace.path) === key)?.id ?? null;
}

export class WorktreeOpener {
  /** Opens in flight per backend and path, so a second tap reuses the first instead of adding the workspace twice. */
  private readonly pending = new Map<string, Promise<WorktreeTarget>>();

  constructor(private readonly deps: WorktreeOpenerDeps) {}

  open(backendId: string, path: string): Promise<WorktreeTarget> {
    if (!validWorktreePath(path)) return Promise.reject(new Error(t('sess.worktreeInvalid')));
    const key = `${backendId}\n${worktreePathKey(path.trim())}`;
    const running = this.pending.get(key);
    if (running) return running;
    const run = this.resolve(backendId, path.trim()).finally(() => this.pending.delete(key));
    this.pending.set(key, run);
    return run;
  }

  private async resolve(backendId: string, path: string): Promise<WorktreeTarget> {
    const known = listedWorkspace(this.deps.list.data(backendId), path);
    if (known) return { workspaceId: known, conversationId: latestConversation(this.deps.list.data(backendId), known) };
    // Not listed here yet: the backend may hold it already (added on another device since the last refresh).
    const { records } = await this.deps.editor.snapshot(backendId);
    const key = worktreePathKey(path);
    if (!records.some((record) => worktreePathKey(record.path) === key)) {
      await this.deps.editor.create(backendId, { name: folderName(path), path });
    }
    // The draft reads the workspace's path from the list, so it must list the workspace before opening.
    await this.deps.list.refresh(backendId);
    let workspaceId = listedWorkspace(this.deps.list.data(backendId), path);
    if (!workspaceId) {
      await this.deps.list.refresh(backendId);
      workspaceId = listedWorkspace(this.deps.list.data(backendId), path);
    }
    if (!workspaceId) throw new Error(t('sess.workspaceSyncFailed'));
    return { workspaceId, conversationId: latestConversation(this.deps.list.data(backendId), workspaceId) };
  }
}
