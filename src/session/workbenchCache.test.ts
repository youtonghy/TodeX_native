import { WORKBENCH_FILE_TTL_MS, WORKBENCH_GIT_TTL_MS, WorkbenchCache } from './workbenchCache';

test('tracks SWR freshness by TTL for directories, files, and git snapshots', () => {
  let now = 10_000;
  const cache = new WorkbenchCache(() => now);
  cache.setDir('b1', '/repo', [{ name: 'src', path: '/repo/src', kind: 'directory' }]);
  cache.setFile('b1', '/repo/a.ts', { name: 'a.ts', path: '/repo/a.ts', mimeType: 'text/plain', text: 'hello' });
  cache.setGitDiff('b1', '/repo', { repositoryPath: '/repo', diff: '+hi', baseRef: 'head', base: 'abc1234', truncated: false });

  expect(cache.getDir('b1', '/repo')).toEqual({ value: [{ name: 'src', path: '/repo/src', kind: 'directory' }], fresh: true });
  expect(cache.getFile('b1', '/repo/a.ts')?.fresh).toBe(true);
  expect(cache.getGitDiff('b1', '/repo')?.fresh).toBe(true);

  now += WORKBENCH_GIT_TTL_MS;
  expect(cache.getGitDiff('b1', '/repo')?.fresh).toBe(false);
  expect(cache.getFile('b1', '/repo/a.ts')?.fresh).toBe(true);

  now += WORKBENCH_FILE_TTL_MS;
  expect(cache.getDir('b1', '/repo')?.fresh).toBe(false);
  expect(cache.getFile('b1', '/repo/a.ts')?.fresh).toBe(false);
});

test('preserves dirty file drafts and drops clean or invalidated entries', () => {
  const cache = new WorkbenchCache(() => 1_000);
  cache.setDraft('b1', '/repo/a.ts', { base: 'old', text: 'new' });
  expect(cache.getDraft('b1', '/repo/a.ts')).toEqual({ base: 'old', text: 'new' });

  // Reverting to base removes the draft.
  cache.setDraft('b1', '/repo/a.ts', { base: 'old', text: 'old' });
  expect(cache.getDraft('b1', '/repo/a.ts')).toBeNull();

  // Files over 512 KiB are not cached in memory.
  cache.setFile('b1', '/repo/huge.txt', { name: 'huge.txt', path: '/repo/huge.txt', mimeType: 'text/plain', text: 'x'.repeat(600 * 1024) });
  expect(cache.getFile('b1', '/repo/huge.txt')).toBeNull();
});

test('invalidates git caches per repository or per backend without touching other backends', () => {
  const cache = new WorkbenchCache(() => 1_000);
  cache.setGitDiff('b1', '/repo1', { repositoryPath: '/repo1', diff: '+1', baseRef: 'head', base: '1', truncated: false });
  cache.setGitDiff('b1', '/repo2', { repositoryPath: '/repo2', diff: '+2', baseRef: 'head', base: '2', truncated: false });
  cache.setGitDiff('b2', '/repo1', { repositoryPath: '/repo1', diff: '+3', baseRef: 'head', base: '3', truncated: false });

  cache.invalidateGit('b1', '/repo1');
  expect(cache.getGitDiff('b1', '/repo1')).toBeNull();
  expect(cache.getGitDiff('b1', '/repo2')).not.toBeNull();
  expect(cache.getGitDiff('b2', '/repo1')).not.toBeNull();

  cache.forgetBackend('b1');
  expect(cache.getGitDiff('b1', '/repo2')).toBeNull();
  expect(cache.getGitDiff('b2', '/repo1')).not.toBeNull();
});
