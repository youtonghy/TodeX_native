import { fileUrlPath, normalizeWorkspacePath, workspaceLinkTarget } from './workspaceLink';

test('normalizeWorkspacePath resolves dots and slashes', () => {
  expect(normalizeWorkspacePath('/repo/src/../app//index.tsx')).toBe('/repo/app/index.tsx');
  expect(normalizeWorkspacePath('./a/b/../c')).toBe('a/c');
});

test('fileUrlPath extracts local file URLs and rejects remote hosts or bad escapes', () => {
  expect(fileUrlPath(new URL('file:///Users/me/repo/README.md#L10'))).toBe('/Users/me/repo/README.md');
  expect(fileUrlPath(new URL('file:///C:/repo/file.ts'))).toBe('C:/repo/file.ts');
  expect(fileUrlPath(new URL('file://remote/share/file.ts'))).toBeNull();
  expect(fileUrlPath(new URL('file:///Users/me/%E0%A4%A'))).toBeNull();
});

test('workspaceLinkTarget classifies loopback, file URLs, relative paths, and HTML preview files', () => {
  const ws = '/workspace/app';
  expect(workspaceLinkTarget('http://localhost:3000/dashboard', ws)).toEqual({
    kind: 'browser-url',
    url: 'http://localhost:3000/dashboard',
  });
  expect(workspaceLinkTarget('http://127.0.0.1:8080', ws, { previewSupported: false })).toBeNull();
  expect(workspaceLinkTarget('https://example.com', ws)).toBeNull();

  expect(workspaceLinkTarget('file:///other/repo/lib.ts#L12', ws)).toEqual({
    kind: 'file',
    filePath: '/other/repo/lib.ts',
  });
  expect(workspaceLinkTarget('src/index.ts#L5', ws)).toEqual({
    kind: 'file',
    filePath: '/workspace/app/src/index.ts',
  });
  expect(workspaceLinkTarget('dist/preview.html', ws)).toEqual({
    kind: 'browser-file',
    filePath: '/workspace/app/dist/preview.html',
  });
  expect(workspaceLinkTarget('../outside.txt', ws)).toBeNull();
  expect(workspaceLinkTarget('src/index.ts', '')).toBeNull();
});
