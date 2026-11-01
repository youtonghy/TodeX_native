import type { SecureRequest, SecureResponse } from '@todex/protocol/secureTransport';
import { listDirectory, readGitWorkingTreeDiff } from './workspaceData';

const json = (status: number, body: unknown): SecureResponse => ({ status, headers: {}, body: new TextEncoder().encode(JSON.stringify(body)) });

test('the whole-repo diff is read for the workspace path', async () => {
  const requests: SecureRequest[] = [];
  const diff = await readGitWorkingTreeDiff(async (request) => {
    requests.push(request);
    return json(200, { repositoryPath: '/w/app', path: '', diff: '+a\n', truncated: true, untracked: false, base: 'abc1234def', baseRef: 'upstream' });
  }, '/w/app/src');
  expect(requests[0]).toMatchObject({ method: 'GET', path: '/v2/git/diff', query: { workspacePath: '/w/app/src' } });
  expect(diff).toEqual({ repositoryPath: '/w/app', diff: '+a\n', truncated: true, base: 'abc1234def', baseRef: 'upstream' });
});

test('an old backend asking for path reads as too old; other failures keep their message', async () => {
  await expect(readGitWorkingTreeDiff(async () => json(400, { code: 'INVALID_REQUEST', message: 'missing field `path`' }), '/w'))
    .rejects.toThrow(/too old/);
  await expect(readGitWorkingTreeDiff(async () => json(404, { code: 'GIT_NOT_A_REPOSITORY', message: 'not a git repository' }), '/w'))
    .rejects.toThrow('not a git repository');
});

test('a directory lists folders first, with absolute paths', async () => {
  const calls: unknown[] = [];
  const entries = await listDirectory({
    listWorkspaceEntries: async (...args) => {
      calls.push(args);
      return { entries: [{ name: 'b.ts', path: 'b.ts', kind: 'file' }, { name: 'lib', path: 'lib', kind: 'directory' }, { name: 'a10', path: 'a10', kind: 'file' }, { name: 'a2', path: 'a2', kind: 'file' }] };
    },
  }, '/w/app/');
  expect(calls).toEqual([['/w/app/', '', 100]]);
  expect(entries.map((entry) => entry.path)).toEqual(['/w/app/lib', '/w/app/a2', '/w/app/a10', '/w/app/b.ts']);
});
