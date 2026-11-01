import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import type { V2ApiClient } from '@todex/protocol/v2';
import { t } from '../i18n';

/** Whole-repo working-tree diff (`GET /v2/git/diff` without `path`), as the desktop reads it. */
export type GitWorkingTreeDiff = {
  repositoryPath: string;
  diff: string;
  truncated: boolean;
  base?: string;
  baseRef?: 'upstream' | 'head' | 'empty';
};

export class WorkspaceRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
    this.name = 'WorkspaceRequestError';
  }
}

function parseBody(response: SecureResponse): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(response.body));
    return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
  } catch {
    return {};
  }
}

/**
 * Reads the working-tree diff of the repository holding `workspacePath`.
 * A backend that predates the whole-repo diff (it requires `path`) throws an
 * error reading "backend too old", like the desktop's `gitDiffUnsupported`.
 */
export async function readGitWorkingTreeDiff(
  fetcher: (request: SecureRequest) => Promise<SecureResponse>,
  workspacePath: string,
): Promise<GitWorkingTreeDiff> {
  const response = await fetcher({ method: 'GET', path: '/v2/git/diff', query: { workspacePath }, headers: { accept: 'application/json' } });
  const body = parseBody(response);
  if (response.status < 200 || response.status >= 300) {
    const code = typeof body.code === 'string' ? body.code : '';
    const message = typeof body.message === 'string' ? body.message : '';
    if (gitDiffPathRequired(response.status, code, message)) throw new WorkspaceRequestError(t('workbench.gitDiffBackendTooOld'), response.status, code);
    throw new WorkspaceRequestError(message || t('workbench.requestFailed', { status: response.status }), response.status, code);
  }
  const baseRef = body.baseRef === 'upstream' || body.baseRef === 'head' || body.baseRef === 'empty' ? body.baseRef : undefined;
  return {
    repositoryPath: typeof body.repositoryPath === 'string' ? body.repositoryPath : workspacePath,
    diff: typeof body.diff === 'string' ? body.diff : '',
    truncated: body.truncated === true,
    ...(typeof body.base === 'string' && body.base ? { base: body.base } : {}),
    ...(baseRef ? { baseRef } : {}),
  };
}

/** An old backend's query rejection for the missing `path` (the desktop's `isGitDiffPathRequired`). */
function gitDiffPathRequired(status: number, code: string, message: string): boolean {
  if (status !== 400 && status !== 422) return false;
  if (code && code !== 'INVALID_REQUEST' && code !== 'VALIDATION_ERROR' && code !== 'BAD_REQUEST') return false;
  return !code || !message || /\bpath\b/i.test(message);
}

export type WorkspaceEntry = { name: string; path: string; kind: 'directory' | 'file' };

/** Entries a workspace listing returns at most; a full page may be cut off (the desktop's `WORKSPACE_LIST_LIMIT`). */
export const WORKSPACE_LIST_LIMIT = 100;

/**
 * One directory's entries: folders first, then natural name order. The
 * backend returns paths relative to `cwd`; they are made absolute here
 * (the desktop's `workspaceFileSource`).
 */
export async function listDirectory(api: Pick<V2ApiClient, 'listWorkspaceEntries'>, directory: string): Promise<WorkspaceEntry[]> {
  const { entries } = await api.listWorkspaceEntries(directory, '', WORKSPACE_LIST_LIMIT);
  const base = directory.replace(/[\\/]$/, '');
  return entries
    .map((entry) => ({ name: entry.name, kind: entry.kind, path: `${base}/${entry.path.replace(/^[/\\]+/, '').replace(/[/\\]+/g, '/')}` }))
    .sort((left, right) => Number(right.kind === 'directory') - Number(left.kind === 'directory') || left.name.localeCompare(right.name, undefined, { numeric: true, sensitivity: 'base' }));
}
