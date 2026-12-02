import { buildConflictMergeDocument, conflictMarkersRemain, excerptMarkdown, excerptName, isWebFile, lineRangeForOffsets } from './filePreview';

test('the merge document holds both versions between markers, and adopting needs every marker gone', () => {
  const doc = buildConflictMergeDocument('mine\nline', 'theirs', 'Local edits', 'Latest backend version');
  expect(doc).toBe('<<<<<<< Local edits\nmine\nline\n=======\ntheirs\n>>>>>>> Latest backend version');
  expect(conflictMarkersRemain(doc)).toBe(true);
  expect(conflictMarkersRemain('mine\nline\ntheirs')).toBe(false);
  expect(conflictMarkersRemain('a\n  =======  \nb')).toBe(true);
  expect(conflictMarkersRemain('a\n>>>>>>> x')).toBe(true);
  // A heading underline of other lengths is not a marker.
  expect(conflictMarkersRemain('Title\n=====')).toBe(false);
});

test('a selection names its file and lines', () => {
  const text = 'one\ntwo\nthree\nfour';
  expect(lineRangeForOffsets(text, 0, 3)).toEqual({ lineStart: 1, lineEnd: 1 });
  expect(lineRangeForOffsets(text, 4, 13)).toEqual({ lineStart: 2, lineEnd: 3 });
  // Through the end of a line, its break included, stays on that line.
  expect(lineRangeForOffsets(text, 4, 8)).toEqual({ lineStart: 2, lineEnd: 2 });
  expect(lineRangeForOffsets(text, 8, 4)).toEqual({ lineStart: 2, lineEnd: 2 });
  expect(excerptName('/w/src/app.ts', { lineStart: 2, lineEnd: 2 })).toBe('app.ts:2');
  expect(excerptName('/w/src/app.ts', { lineStart: 2, lineEnd: 5 })).toBe('app.ts:2-5');
});

test('an excerpt is fenced longer than any backticks it holds', () => {
  expect(excerptMarkdown('app.ts:2 excerpt', '/w/app.ts', 'const a = 1;\n', 'typescript'))
    .toBe('app.ts:2 excerpt (/w/app.ts)\n```typescript\nconst a = 1;\n```');
  expect(excerptMarkdown('x', '/w/README.md', 'see ```js``` here')).toBe('x (/w/README.md)\n````\nsee ```js``` here\n````');
});

test('HTML and SVG files open as web pages', () => {
  expect(isWebFile('/w/index.html')).toBe(true);
  expect(isWebFile('/w/a.HTM')).toBe(true);
  expect(isWebFile('/w/logo.svg')).toBe(true);
  expect(isWebFile('/w/app.ts')).toBe(false);
  expect(isWebFile('/w/html')).toBe(false);
});
