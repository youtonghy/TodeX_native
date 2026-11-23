import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import {
  groupWorkspaceEntries,
  groupWorkspacesTogether,
  moveWorkspaceToGroup,
  newWorkspaceGroupId,
  nextWorkspaceSortOrder,
  normalizeWorkspaceTags,
  parseWorkspaceSyncDeleted,
  parseWorkspaceSyncRejected,
  parseWorkspaceSyncResponse,
  prepareWorkspaceSyncPayload,
  removeWorkspaceFromGroup,
  renameWorkspaceGroup,
  setWorkspaceGroupTags,
  suggestWorkspaceGroupName,
  ungroupWorkspaceGroup,
  workspaceLayoutPatches,
  type WorkspaceRecord,
  type WorkspaceSidebarEntry,
} from '@todex/protocol/todex';
import { t } from '../i18n';

// Workspace records written from the phone (the desktop's createWorkspace,
// updateWorkspace, removeWorkspace and sidebar group actions). The backend
// keeps them (`/v2/workspaces`, TodeX_backend docs/API.md): each change reads
// its current snapshot, edits the records it touches there with a new
// `updatedAt`, and sends only those, which the backend merges newest first;
// a delete leaves a tombstone there that keeps other devices from pushing the
// workspace back.

/** What the editor needs of a backend's link. */
export type WorkspaceLinks = {
  link: (backendId: string) => { fetch: (request: SecureRequest) => Promise<SecureResponse> } | undefined;
};

/** A backend's workspaces as it stores them now. */
export type WorkspaceSnapshot = {
  records: WorkspaceRecord[];
  /** The backend reports deletions to the other devices; older ones do not, so the phone does not delete there. */
  deletesSync: boolean;
};

/** One level of the backend's directories (`GET /v2/workspace/directories`). */
export type DirectoryListing = { roots: string[]; current: string; parent: string | null; entries: { name: string; path: string }[] };

const JSON_HEADERS = { 'content-type': 'application/json', accept: 'application/json' };

function readJson(response: SecureResponse): unknown {
  const text = new TextDecoder().decode(response.body);
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** The backend's `{ code, message }` error, else the HTTP status. */
function failure(response: SecureResponse, fallback: string): Error {
  const body = readJson(response);
  const message = body && typeof body === 'object' && 'message' in body && typeof body.message === 'string' ? body.message : '';
  return new Error(message || `${fallback} (${response.status})`);
}

/** The order the sidebar shows (`orderedWorkspaces`), which layout changes renumber. */
export function sidebarOrder(records: readonly WorkspaceRecord[]): WorkspaceRecord[] {
  return [...records].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** The name a new workspace takes from its folder (the desktop's `displayNameFromPath`). */
export function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() || path;
}

/**
 * The name the list shows (the desktop's `workspaceDisplayName`): a record
 * whose name is a path (created elsewhere from its folder) shows its last
 * folder instead.
 */
export function workspaceDisplayName(workspace: Pick<WorkspaceRecord, 'name' | 'path'>): string {
  const name = workspace.name.trim();
  if (name && !/[\\/]/.test(name)) return name;
  return folderName(workspace.path) || name;
}

/** A sidebar layout change: groups made, renamed, left or dissolved. */
export type LayoutChange =
  | { kind: 'move'; workspaceId: string; groupId: string }
  | { kind: 'groupWith'; workspaceId: string; otherId: string }
  | { kind: 'leave'; workspaceId: string }
  | { kind: 'ungroup'; groupId: string }
  | { kind: 'renameGroup'; groupId: string; name: string }
  | { kind: 'groupTags'; groupId: string; tags: string[] };

/** The entries after `change`, with the protocol's sidebar operations. */
export function applyLayout(entries: WorkspaceSidebarEntry[], change: LayoutChange): WorkspaceSidebarEntry[] {
  switch (change.kind) {
    case 'move':
      return moveWorkspaceToGroup(entries, change.workspaceId, change.groupId);
    case 'groupWith': {
      const records = entries.flatMap((entry) => (entry.kind === 'workspace' ? [entry.workspace] : entry.workspaces));
      const workspace = records.find((record) => record.id === change.workspaceId);
      const other = records.find((record) => record.id === change.otherId);
      if (!workspace || !other) return entries;
      // Dropped onto: the target keeps its place and the group is named after both.
      return groupWorkspacesTogether(entries, change.otherId, change.workspaceId, {
        id: newWorkspaceGroupId(),
        fallbackName: suggestWorkspaceGroupName(other.name, workspace.name, t('sidebar.newGroupName')),
      });
    }
    case 'leave':
      return removeWorkspaceFromGroup(entries, change.workspaceId);
    case 'ungroup':
      return ungroupWorkspaceGroup(entries, change.groupId);
    case 'renameGroup':
      return renameWorkspaceGroup(entries, change.groupId, change.name);
    case 'groupTags':
      return setWorkspaceGroupTags(entries, change.groupId, change.tags);
  }
}

export class WorkspaceEditor {
  constructor(
    private readonly links: WorkspaceLinks,
    /** The conversation list reads the result (and refreshes its workspaces). */
    private readonly onChanged: (backendId: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  private async request(backendId: string, request: SecureRequest): Promise<SecureResponse> {
    const link = this.links.link(backendId);
    if (!link) throw new Error(t('history.notConnected'));
    return link.fetch(request);
  }

  async snapshot(backendId: string): Promise<WorkspaceSnapshot> {
    const response = await this.request(backendId, { method: 'GET', path: '/v2/workspaces', headers: { accept: 'application/json' } });
    if (response.status < 200 || response.status >= 300) throw failure(response, t('sess.workspaceSyncFailed'));
    const body = readJson(response);
    return { records: parseWorkspaceSyncResponse(body), deletesSync: parseWorkspaceSyncDeleted(body) !== null };
  }

  /** Sends changed records; a record the backend refused (its directory gone or outside the roots) fails the change. */
  private async put(backendId: string, records: WorkspaceRecord[]): Promise<void> {
    if (!records.length) return;
    const response = await this.request(backendId, {
      method: 'PUT',
      path: '/v2/workspaces',
      headers: JSON_HEADERS,
      body: JSON.stringify({ workspaces: prepareWorkspaceSyncPayload(records) }),
    });
    if (response.status < 200 || response.status >= 300) throw failure(response, t('sess.workspaceSyncFailed'));
    const rejected = parseWorkspaceSyncRejected(readJson(response));
    this.onChanged(backendId);
    if (rejected.length) throw new Error(rejected[0]?.message || t('sess.workspaceSyncRejected', { paths: rejected.map((item) => item.path).join(', ') }));
  }

  /** Adds a workspace for `path`, after the others (the desktop's `createWorkspace`). */
  async create(backendId: string, input: { name: string; path: string }): Promise<void> {
    const path = input.path.trim();
    if (!path) throw new Error(t('alert.missingDirectory'));
    const { records } = await this.snapshot(backendId);
    const now = this.now();
    await this.put(backendId, [{
      // A placeholder the sync format requires; the backend assigns the stable id from the path.
      id: `workspace-${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      name: input.name.trim() || folderName(path),
      path,
      sessionId: '',
      tenantId: '',
      threadId: '',
      model: '',
      reasoningEffort: null,
      approvalPolicy: 'on-request',
      sandboxMode: 'workspace-write',
      createdAt: now,
      updatedAt: now,
      sortOrder: nextWorkspaceSortOrder(records),
    }]);
  }

  /**
   * Renames, moves to another directory or retags a workspace. The backend
   * derives a workspace's id from its path, so a new directory makes a new
   * record and the old one is deleted, which needs a backend that reports
   * deletions (else the other devices would keep both).
   */
  async update(backendId: string, workspaceId: string, patch: { name?: string; path?: string; tags?: string[] }): Promise<void> {
    const { records, deletesSync } = await this.snapshot(backendId);
    const record = records.find((item) => item.id === workspaceId);
    if (!record) throw new Error(t('sess.workspaceSyncFailed'));
    const name = patch.name?.trim();
    const path = patch.path?.trim();
    const moved = Boolean(path) && path !== record.path;
    if (moved && !deletesSync) throw new Error(t('workspace.deleteNeedsUpgrade'));
    await this.put(backendId, [{
      ...record,
      ...(name ? { name } : {}),
      ...(path ? { path } : {}),
      ...(patch.tags ? { tags: normalizeWorkspaceTags(patch.tags) } : {}),
      updatedAt: this.now(),
    }]);
    if (moved) await this.deleteRecord(backendId, workspaceId);
  }

  /**
   * Deletes the workspace (`DELETE /v2/workspaces/{id}`): its running turns
   * stop, its conversations stay on the backend. Refused where the backend
   * cannot tell the other devices, which would add it back.
   */
  async remove(backendId: string, workspaceId: string): Promise<void> {
    const { deletesSync } = await this.snapshot(backendId);
    if (!deletesSync) throw new Error(t('workspace.deleteNeedsUpgrade'));
    await this.deleteRecord(backendId, workspaceId);
  }

  private async deleteRecord(backendId: string, workspaceId: string): Promise<void> {
    const response = await this.request(backendId, { method: 'DELETE', path: `/v2/workspaces/${encodeURIComponent(workspaceId)}`, headers: { accept: 'application/json' } });
    // 404: the backend holds no such workspace, which is what was asked.
    if ((response.status < 200 || response.status >= 300) && response.status !== 404) throw failure(response, t('sess.workspaceDeleteSyncFailed'));
    this.onChanged(backendId);
  }

  /** Applies a group change to the current layout and sends the workspaces whose group or place changed. */
  async layout(backendId: string, change: LayoutChange): Promise<void> {
    const { records } = await this.snapshot(backendId);
    const next = applyLayout(groupWorkspaceEntries(sidebarOrder(records)), change);
    const now = this.now();
    const byId = new Map(records.map((record) => [record.id, record]));
    await this.put(backendId, workspaceLayoutPatches(next).flatMap(({ id, patch }) => {
      const record = byId.get(id);
      return record ? [{ ...record, ...patch, updatedAt: now }] : [];
    }));
  }

  /** One level of the backend's directories, from `path` or the first root. */
  async directories(backendId: string, path?: string): Promise<DirectoryListing> {
    const response = await this.request(backendId, {
      method: 'GET',
      path: '/v2/workspace/directories',
      ...(path ? { query: { path } } : {}),
      headers: { accept: 'application/json' },
    });
    if (response.status < 200 || response.status >= 300) throw failure(response, t('app.workspaceReadFailed'));
    return parseListing(readJson(response));
  }

  /** Creates `name` right under `parent` and lists the new folder (`POST /v2/workspace/directories`). */
  async createDirectory(backendId: string, parent: string, name: string): Promise<DirectoryListing> {
    const response = await this.request(backendId, {
      method: 'POST',
      path: '/v2/workspace/directories',
      headers: JSON_HEADERS,
      body: JSON.stringify({ parent, name: name.trim() }),
    });
    // Older backends only route GET here.
    if (response.status === 405) throw new Error(t('workspace.dirCreateUnsupported'));
    if (response.status < 200 || response.status >= 300) throw failure(response, t('workspace.dirCreateFailed', { status: response.status }));
    return parseListing(readJson(response));
  }
}

function parseListing(value: unknown): DirectoryListing {
  const body = value && typeof value === 'object' ? value : {};
  const text = (key: string) => (key in body ? Reflect.get(body, key) : undefined);
  const current = text('current');
  if (typeof current !== 'string' || !current) throw new Error(t('workspace.noCurrentDir'));
  const parent = text('parent');
  const roots = text('roots');
  const entries = text('entries');
  return {
    current,
    parent: typeof parent === 'string' && parent ? parent : null,
    roots: Array.isArray(roots) ? roots.filter((root): root is string => typeof root === 'string') : [],
    entries: Array.isArray(entries) ? entries.flatMap((entry: unknown) => {
      if (!entry || typeof entry !== 'object' || !('path' in entry) || typeof entry.path !== 'string') return [];
      const name = 'name' in entry && typeof entry.name === 'string' ? entry.name : folderName(entry.path);
      return [{ name, path: entry.path }];
    }) : [],
  };
}
