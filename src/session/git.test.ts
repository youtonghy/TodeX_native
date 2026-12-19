import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import {
  GitRequestError, gitFileBadge, gitRepoOptions, isUncertainGitOutcome, nextCommitReveal, readGitPullRequest, readGitScan, readGitStatus,
  retryWhenBusy, runGitOperation, shouldPrefetchCommits, type GitRepositoryItem, type GitStatusSummary,
} from './git';
import { buildGitAgentPrompt, buildGitFailurePrompt, GIT_ACTIONS, worktreeTarget } from './gitActions';
import { GitPanel } from './gitPanel';
import { workbenchCache } from './workbenchCache';

beforeEach(() => {
  workbenchCache.clear();
});

const json = (status: number, body: unknown): SecureResponse => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) });

const status = (path: string, initialized = true): GitStatusSummary => ({
  repositoryPath: path, initialized, branch: 'main', worktreeKind: 'main', changedFiles: 0, additions: 0, deletions: 0, statsTruncated: false,
});

const repo = (path: string, files = 0, extra: Partial<GitRepositoryItem> = {}): GitRepositoryItem => ({
  path, name: path.split('/').pop() ?? path, branch: 'main',
  files: Array.from({ length: files }, (_, index) => ({ path: `f${index}`, status: ' M' })),
  additions: files, deletions: 0, initialEligible: false, filesTruncated: false, ...extra,
});

test('the status keeps upstream fields only when the backend sends them', async () => {
  const requests: SecureRequest[] = [];
  const fetcher = async (request: SecureRequest) => {
    requests.push(request);
    return json(200, { repositoryPath: '/w/app', initialized: true, branch: null, worktreeKind: 'linked', changedFiles: 2, additions: 3, deletions: 1, statsTruncated: false, upstream: null, ahead: 4, behind: null });
  };
  const summary = await readGitStatus(fetcher, '/w/app/src');
  expect(requests[0]).toMatchObject({ method: 'GET', path: '/v2/git/status', query: { workspacePath: '/w/app/src' } });
  expect(summary).toEqual({ repositoryPath: '/w/app', initialized: true, branch: null, worktreeKind: 'linked', changedFiles: 2, additions: 3, deletions: 1, statsTruncated: false, upstream: null, ahead: 4, behind: null });

  const old = await readGitStatus(async () => json(200, { repositoryPath: '/w', initialized: true, branch: 'main', changedFiles: 0 }), '/w');
  expect('ahead' in old).toBe(false);
});

test('malformed entries are dropped and missing fields take defaults', async () => {
  const repos = await readGitScan(async () => json(200, { repositories: [{ path: '/w/a', files: [{ path: 'x', status: '??' }, 'junk'] }, { name: 'no path' }] }), '/w');
  expect(repos).toEqual([{ path: '/w/a', name: '', branch: '', files: [{ path: 'x', status: '??' }, { path: '', status: '' }], additions: 0, deletions: 0, initialEligible: false, filesTruncated: false }]);
  const pr = await readGitPullRequest(async () => json(200, { repositoryPath: '/w', initialized: true, branch: 'feature', pullRequest: null }), '/w');
  expect(pr.pullRequest).toBeNull();
});

test('write failures say whether the repository may have changed', async () => {
  const fail = (status: number, body: unknown) => runGitOperation(async () => json(status, body), '/w', { action: 'push' }).catch((error: unknown) => error);
  const failed = await fail(422, { code: 'GIT_COMMAND_FAILED', message: 'rejected' });
  expect(failed).toBeInstanceOf(GitRequestError);
  expect(failed).toMatchObject({ message: 'rejected', status: 422, unknownOutcome: false });
  expect(await fail(502, { code: 'GIT_PARTIAL_SUCCESS', message: 'partial' })).toMatchObject({ unknownOutcome: true });
  expect(await fail(500, {})).toMatchObject({ unknownOutcome: true });
  // A write that never answered may have run; a read never counts as a write.
  const lost = await runGitOperation(async () => { throw new Error('socket closed'); }, '/w', { action: 'push' }).catch((error: unknown) => error);
  expect(lost).toMatchObject({ message: 'socket closed', unknownOutcome: true });
  const readLost = await readGitStatus(async () => { throw new Error('socket closed'); }, '/w').catch((error: unknown) => error);
  expect(readLost).toMatchObject({ unknownOutcome: false });
  expect(isUncertainGitOutcome({ status: 409, code: 'CONFLICT' })).toBe(false);
});

test('an operation posts the fixed action and drops the legacy placeholder output', async () => {
  const requests: SecureRequest[] = [];
  const output = await runGitOperation(async (request) => {
    requests.push(request);
    return json(200, { repositoryPath: '/w', action: 'create-branch', output: 'Operation completed' });
  }, '/w', { action: 'create-branch', branchName: 'feature' });
  expect(output).toBe('');
  expect(requests[0]).toMatchObject({ method: 'POST', path: '/v2/git/operation' });
  expect(JSON.parse(String(requests[0]?.body))).toEqual({ workspacePath: '/w', operation: { action: 'create-branch', branchName: 'feature' } });
});

test('a busy backend is retried a few times, other failures are not', async () => {
  const waits: number[] = [];
  let calls = 0;
  const signal = new AbortController().signal;
  const busy = new GitRequestError('busy', 409, 'CONFLICT', false);
  await expect(retryWhenBusy(async () => { calls += 1; if (calls < 3) throw busy; return 'ok'; }, signal, async (ms) => { waits.push(ms); })).resolves.toBe('ok');
  expect(waits).toEqual([500, 1500]);
  calls = 0;
  await expect(retryWhenBusy(async () => { calls += 1; throw busy; }, signal, async () => undefined)).rejects.toBe(busy);
  expect(calls).toBe(4);
  calls = 0;
  await expect(retryWhenBusy(async () => { calls += 1; throw new GitRequestError('gone', 404, '', false); }, signal, async () => undefined)).rejects.toThrow('gone');
  expect(calls).toBe(1);
});

test('commit paging names what the next expand shows', () => {
  expect(nextCommitReveal(6, 1, true)).toEqual({ count: 5 });
  expect(nextCommitReveal(6, 6, true)).toEqual({});
  expect(nextCommitReveal(3, 3, false)).toBeNull();
  expect(shouldPrefetchCommits(6, 6, true)).toBe(true);
  expect(shouldPrefetchCommits(11, 6, true)).toBe(false);
});

test('file badges follow porcelain status', () => {
  expect(['??', ' M', 'M ', 'A ', ' D', 'R ', 'UU', 'AA'].map((code) => gitFileBadge(code).code)).toEqual(['U', 'M', 'M', 'A', 'D', 'R', '!', '!']);
});

test('the repository holding the workspace is picked unless another was chosen', () => {
  const repos = [repo('/w/b', 2), repo('/w/a')];
  expect(gitRepoOptions('/w', 'w', status('/w/a'), repos, undefined).selected).toBe('/w/a');
  expect(gitRepoOptions('/w', 'w', status('/w/a'), repos, '/w/b').selected).toBe('/w/b');
  // A stale choice falls back; outside any repository the one with changes comes first.
  expect(gitRepoOptions('/w', 'w', status('/w', false), repos, '/w/gone').selected).toBe('/w/b');
  const pseudo = repo('/w', 0, { branch: 'UNINITIALIZED', initialEligible: true });
  const { options } = gitRepoOptions('/w', 'Work', status('/w', false), [pseudo, ...repos], undefined);
  expect(options.map((option) => [option.path, option.uninitialized])).toEqual([['/w/b', false], ['/w', true], ['/w/a', false]]);
});

test('agent prompts name the workspace, and PR actions get the PR scope', () => {
  const prompt = buildGitAgentPrompt('commit', { workspacePath: '/w/app', workspaceName: 'App' });
  expect(prompt).toContain('"/w/app"');
  expect(prompt).toContain('"App"');
  expect(buildGitAgentPrompt('fix-pr-checks', { workspacePath: '/w' }).length).toBeGreaterThan(buildGitAgentPrompt('commit', { workspacePath: '/w' }).length);
  expect(() => buildGitAgentPrompt('commit', { workspacePath: ' ' })).toThrow();
  const failure = buildGitFailurePrompt({ workspacePath: '/w' }, { id: 'push', operation: { action: 'push' }, error: 'rejected', unknown: false });
  expect(failure).toContain('"rejected"');
  expect(failure).toContain('{"action":"push"}');
  expect(GIT_ACTIONS.find((action) => action.id === 'switch-worktree')?.mode).toBe('direct');
});

test('a worktree goes next to the main one under todex/', () => {
  expect(worktreeTarget(' todex/fix-login/ ', '/home/me/app')).toEqual({ branch: 'todex/fix-login', path: '/home/me/todex/fix-login' });
  expect(worktreeTarget('', '/home/me/app')).toBeNull();
});

/** A backend answering the panel's reads from fixed responses, recording the paths asked for. */
function backend(responses: Record<string, (request: SecureRequest) => SecureResponse>) {
  const calls: string[] = [];
  const fetcher = async (request: SecureRequest) => {
    calls.push(request.path);
    const answer = responses[request.path];
    return answer ? answer(request) : json(404, { message: 'missing' });
  };
  return { calls, fetcher };
}

const choices = () => {
  const stored: Record<string, string> = {};
  return { stored, get: async (key: string) => stored[key], set: (key: string, path: string) => { stored[key] = path; } };
};

test('the panel reads one section after another and locks writes after an unknown outcome', async () => {
  const { calls, fetcher } = backend({
    '/v2/git/status': () => json(200, status('/w')),
    '/v2/git/scan': () => json(200, { repositories: [repo('/w', 1)] }),
    '/v2/git/log': () => json(200, { repositoryPath: '/w', initialized: true, commits: [{ sha: 'abc', subject: 'one', authorName: 'A', authoredAt: 1, pushed: false }], hasMore: false }),
    '/v2/git/workspace': () => json(200, { repositoryPath: '/w', initialized: true, currentBranch: 'main', branches: [{ name: 'main', current: true, remote: false }], worktrees: [], dirty: false }),
    '/v2/git/pull-request': () => json(200, { repositoryPath: '/w', initialized: true, branch: 'main', pullRequest: null }),
    '/v2/git/operation': () => json(502, { code: 'GIT_PARTIAL_SUCCESS', message: 'timed out' }),
  });
  const panel = new GitPanel('b:/w', '/w', 'w', { fetcher: () => fetcher, choices: choices(), wait: async () => undefined });
  await panel.load();
  expect(calls).toEqual(['/v2/git/status', '/v2/git/scan', '/v2/git/log', '/v2/git/workspace', '/v2/git/pull-request']);
  const state = panel.state.get();
  expect(state.files).toHaveLength(1);
  expect(state.commits.items.map((commit) => commit.sha)).toEqual(['abc']);
  expect(state.workspace.data?.currentBranch).toBe('main');

  expect(await panel.run('push', { action: 'push' }, 'workspace', false)).toBe(false);
  expect(panel.state.get()).toMatchObject({ outcomeUnknown: true, failure: { id: 'push', error: 'timed out', unknown: true } });
  calls.length = 0;
  expect(await panel.run('push', { action: 'push' }, 'workspace', false)).toBe(false);
  expect(calls).toEqual([]);
  // A fresh read of the repository ends the lock.
  await panel.refresh('workspace');
  expect(panel.state.get().outcomeUnknown).toBe(false);
});

test('a running conversation blocks writes, and an answer for a repository left behind is dropped', async () => {
  let release: () => void = () => undefined;
  const slow = new Promise<void>((resolve) => { release = resolve; });
  const { calls, fetcher } = backend({
    '/v2/git/status': (request) => json(200, status(typeof request.query === 'object' && !(request.query instanceof URLSearchParams) ? request.query.workspacePath ?? '' : '')),
    '/v2/git/scan': () => json(200, { repositories: [repo('/w/a'), repo('/w/b')] }),
    '/v2/git/log': () => json(200, { repositoryPath: '', initialized: true, commits: [], hasMore: false }),
    '/v2/git/workspace': () => json(200, { repositoryPath: '/w/a', initialized: true, currentBranch: 'main', branches: [], worktrees: [], dirty: false }),
    '/v2/git/pull-request': () => json(200, { repositoryPath: '/w/a', initialized: true, branch: 'main', pullRequest: null }),
  });
  const store = choices();
  const gated = async (request: SecureRequest) => {
    if (request.path === '/v2/git/operation') { await slow; return json(200, { output: 'done' }); }
    return fetcher(request);
  };
  const panel = new GitPanel('b:/w', '/w', 'w', { fetcher: () => gated, choices: store, wait: async () => undefined });
  await panel.load();
  expect(panel.state.get().repoPath).toBe('/w');
  expect(await panel.run('push', { action: 'push' }, 'workspace', true)).toBe(false);

  const running = panel.run('create-branch', { action: 'create-branch', branchName: 'x' }, 'workspace', false);
  await panel.selectRepo('/w/b');
  release();
  expect(await running).toBe(false);
  expect(panel.state.get()).toMatchObject({ repoPath: '/w/b', output: '', pending: null });
  expect(store.stored['b:/w']).toBe('/w/b');
  expect(calls.filter((path) => path === '/v2/git/status').length).toBeGreaterThanOrEqual(2);
});
