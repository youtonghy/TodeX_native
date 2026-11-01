import { HIGHLIGHT_MAX_LINES, codeLanguage, fenceLanguage, highlightLines, isMarkdownFile } from './highlight';

test('languages come from the file name or extension, as on the desktop', () => {
  expect(codeLanguage('/w/app/src/index.tsx')).toBe('typescript');
  expect(codeLanguage('/w/app/Dockerfile.dev')).toBe('dockerfile');
  expect(codeLanguage('/w/app/.env.local')).toBe('bash');
  expect(codeLanguage('/w/app/CMakeLists.txt')).toBe('cmake');
  expect(codeLanguage('/w/app/notes.txt')).toBe('plaintext');
  expect(isMarkdownFile('/w/README.md')).toBe(true);
  expect(isMarkdownFile('/w/readme.txt')).toBe(false);
  expect(fenceLanguage('ts')).toBe('typescript');
  expect(fenceLanguage('sh')).toBe('bash');
  expect(fenceLanguage('html')).toBe('xml');
  expect(fenceLanguage('nonsense')).toBe('plaintext');
});

test('code comes back as per-line tokens with scopes; multi-line spans split per line', () => {
  const lines = highlightLines('const a = "x < y"; /* one\ntwo */\nreturn a;', 'typescript');
  expect(lines).toHaveLength(3);
  expect(lines[0]).toContainEqual({ text: 'const', scope: 'keyword' });
  expect(lines[0]).toContainEqual({ text: '"x < y"', scope: 'string' });
  expect(lines[0].at(-1)).toEqual({ text: '/* one', scope: 'comment' });
  expect(lines[1][0]).toEqual({ text: 'two */', scope: 'comment' });
  expect(lines.map((line) => line.map((token) => token.text).join(''))).toEqual(['const a = "x < y"; /* one', 'two */', 'return a;']);
});

test('plain text and oversized files are not highlighted', () => {
  expect(highlightLines('a\nb', 'plaintext')).toEqual([[{ text: 'a' }], [{ text: 'b' }]]);
  const big = 'x\n'.repeat(HIGHLIGHT_MAX_LINES + 1);
  expect(highlightLines(big, 'python').every((line) => line.every((token) => token.scope === undefined))).toBe(true);
});
