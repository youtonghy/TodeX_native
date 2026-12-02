import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import { ciSummary, parseGitHubListPage, pinCurrentPullRequest, readGitHubList, runDuration, runFailed, type GitHubRunItem } from './git';
import { buildGitHubItemPrompt } from './gitActions';
import { GitHubList, loadedOpenCount } from './gitHubLists';

/** One query parameter of a request (the reader always sends a record). */
const param = (request: SecureRequest, key: string): string | undefined => {
  const query = request.query;
  return query && typeof query === 'object' && !(query instanceof URLSearchParams) ? query[key] : undefined;
};

const json = (status: number, body: unknown): SecureResponse => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) });

const run = (id: number, status: string, conclusion?: string): GitHubRunItem => ({
  id, runNumber: id, workflow: 'CI', title: `run ${id}`, event: 'push', branch: 'main', headSha: 'abcdef1234567890', status,
  ...(conclusion ? { conclusion } : {}), url: '', createdAt: '', updatedAt: '',
});

const issue = (number: number) => ({ number, title: `#${number}`, url: `https://github.com/o/r/issues/${number}`, state: 'open', author: 'me', updatedAt: '', comments: 0, labels: [] });

test('list pages are read field by field, with the filter and cursor in the query', async () => {
  const requests: SecureRequest[] = [];
  const page = await readGitHubList(async (request) => {
    requests.push(request);
    return json(200, {
      repositoryPath: '/w', initialized: true, repository: 'github.com/o/r', branch: 'main', nextCursor: 'c2',
      items: [
        { number: 3, title: 'Fix', url: 'https://github.com/o/r/pull/3', state: 'open', draft: true, author: 'a', headRef: 'f', baseRef: 'main', updatedAt: '2026-01-01T00:00:00Z', comments: 2, labels: [{ name: 'bug', color: 'd73a4a' }, { color: 'x' }], reviewDecision: 'approved', checks: 'failure' },
        { title: 'no number' },
        'junk',
      ],
    });
  }, '/w', 'pull-requests', { state: 'closed', cursor: 'c1', branch: '' });
  expect(requests[0]).toMatchObject({ method: 'GET', path: '/v2/git/pull-requests', query: { workspacePath: '/w', state: 'closed', cursor: 'c1' } });
  expect(requests[0]?.query).not.toHaveProperty('branch');
  expect(page.nextCursor).toBe('c2');
  expect(page.items).toEqual([{
    number: 3, title: 'Fix', url: 'https://github.com/o/r/pull/3', state: 'open', draft: true, author: 'a', headRef: 'f', baseRef: 'main',
    updatedAt: '2026-01-01T00:00:00Z', comments: 2, labels: [{ name: 'bug', color: 'd73a4a' }], reviewDecision: 'approved', checks: 'failure',
  }]);

  const runs = parseGitHubListPage('runs', { initialized: true, items: [{ id: 9, runNumber: 4, status: 'completed', conclusion: 'failure', startedAt: '' }, { runNumber: 1 }] }, '/w');
  expect(runs.items).toEqual([{ id: 9, runNumber: 4, workflow: '', title: '', event: '', branch: '', headSha: '', status: 'completed', conclusion: 'failure', url: '', createdAt: '', updatedAt: '' }]);
  expect(runs.repositoryPath).toBe('/w');
  expect('nextCursor' in runs).toBe(false);
  const issues = parseGitHubListPage('issues', { items: [{ number: 1, state: 'closed', stateReason: 'not_planned' }] }, '/w');
  expect(issues.items[0]).toMatchObject({ number: 1, state: 'closed', stateReason: 'not_planned', labels: [] });
});

test('failed runs, the CI summary, durations and the pinned pull request', () => {
  expect(runFailed(run(1, 'completed', 'failure'))).toBe(true);
  expect(runFailed(run(1, 'completed', 'timed_out'))).toBe(true);
  expect(runFailed(run(1, 'completed', 'cancelled'))).toBe(false);
  expect(runFailed(run(1, 'in_progress'))).toBe(false);
  expect(ciSummary([run(1, 'completed', 'failure'), run(2, 'queued'), run(3, 'completed', 'success')])).toEqual({ failing: 1, running: 1 });
  expect(ciSummary([])).toBeNull();
  expect(runDuration('2026-01-01T00:00:00Z', '2026-01-01T00:04:12Z')).toBe('4m 12s');
  expect(runDuration('2026-01-01T00:00:00Z', '2026-01-01T02:05:00Z')).toBe('2h 5m');
  expect(runDuration(undefined, '2026-01-01T00:00:00Z')).toBe('');
  expect(pinCurrentPullRequest([{ number: 1 }, { number: 2 }, { number: 3 }], 2).map((pr) => pr.number)).toEqual([2, 1, 3]);
});

test('issue and run prompts name the workspace and the item', () => {
  const issuePrompt = buildGitHubItemPrompt({ kind: 'issue', number: 7, title: 'Crash', url: 'https://github.com/o/r/issues/7' }, { workspacePath: '/w', workspaceName: 'App' });
  expect(issuePrompt).toContain('"/w"');
  expect(issuePrompt).toContain('"App"');
  expect(issuePrompt).toContain('#7: Crash');
  const runPrompt = buildGitHubItemPrompt({ kind: 'run', id: 99, runNumber: 4, workflow: 'CI', title: 't', branch: 'main', headSha: 'abcdef1234567890', url: 'u' }, { workspacePath: '/w' });
  expect(runPrompt).toContain('abcdef123456');
  expect(runPrompt).not.toContain('abcdef1234567');
  expect(runPrompt).toContain('gh run view 99');
  expect(() => buildGitHubItemPrompt({ kind: 'issue', number: 1, title: '', url: '' }, { workspacePath: '' })).toThrow();
});

test('a list loads its first page once, pages on without duplicates, and starts over for another filter', async () => {
  const requests: SecureRequest[] = [];
  const fetcher = async (request: SecureRequest) => {
    requests.push(request);
    const cursor = param(request, 'cursor');
    if (param(request, 'state') === 'closed') return json(200, { initialized: true, items: [issue(50)] });
    return cursor
      ? json(200, { initialized: true, items: [issue(2), issue(3)] })
      : json(200, { initialized: true, repository: 'github.com/o/r', items: [issue(1), issue(2)], nextCursor: 'p2' });
  };
  const list = new GitHubList('issues', { fetcher: () => fetcher, wait: async () => undefined });
  list.show('/w', { state: 'open' });
  list.show('/w', { state: 'open' });
  await Promise.resolve();
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(requests).toHaveLength(1);
  expect(list.state.get()).toMatchObject({ initialized: true, cursor: 'p2', loading: false, repository: 'github.com/o/r' });
  expect(loadedOpenCount(list.state.get(), 'open')).toBeUndefined();

  await list.loadMore();
  expect(requests[1]?.query).toMatchObject({ state: 'open', cursor: 'p2' });
  expect(list.state.get().items.map((item) => item.number)).toEqual([1, 2, 3]);
  expect(list.state.get().cursor).toBeUndefined();
  expect(loadedOpenCount(list.state.get(), 'open')).toBe(3);
  expect(loadedOpenCount(list.state.get(), 'all')).toBeUndefined();

  // Showing the loaded list again reads nothing.
  list.show('/w', { state: 'open' });
  expect(requests).toHaveLength(2);

  list.show('/w', { state: 'closed' });
  expect(list.state.get().items).toEqual([]);
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(list.state.get().items.map((item) => item.number)).toEqual([50]);

  list.refresh();
  expect(list.state.get()).toMatchObject({ loading: true, items: [issue(50)] });
});

test('a 404 marks the list unsupported, other failures keep a retryable error, and a stale answer is dropped', async () => {
  const unsupported = new GitHubList('runs', { fetcher: () => async () => json(404, { code: 'NOT_FOUND', message: 'no route' }), wait: async () => undefined });
  unsupported.show('/w', {});
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(unsupported.state.get()).toMatchObject({ unsupported: true, error: '', loading: false });

  let answer: (response: SecureResponse) => void = () => undefined;
  const slow = new GitHubList('runs', {
    fetcher: () => (request) => (param(request, 'branch') === 'old'
      ? new Promise<SecureResponse>((resolve) => { answer = resolve; })
      : Promise.resolve(json(500, { message: 'gh failed' }))),
    wait: async () => undefined,
  });
  slow.show('/w', { branch: 'old' });
  slow.show('/w', { branch: 'new' });
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  answer(json(200, { initialized: true, items: [run(1, 'queued')] }));
  await new Promise((resolve) => { setTimeout(resolve, 0); });
  expect(slow.state.get()).toMatchObject({ items: [], error: 'gh failed', unsupported: false });
});
