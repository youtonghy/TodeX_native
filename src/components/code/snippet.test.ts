import { cachedCodeRuns, clearCodeRunCache, codeRuns, highlightCodeRuns, isSmallSnippet } from './snippet';

afterEach(clearCodeRunCache);

test('runs merge neighbours of one style across lines and keep the text whole', () => {
  const runs = codeRuns([
    [{ text: 'const', scope: 'keyword' }, { text: ' a = ' }, { text: '1', scope: 'number' }],
    [{ text: 'let', scope: 'keyword' }],
    [],
    [{ text: '// one', scope: 'comment' }],
    [{ text: '// two', scope: 'comment' }],
  ]);
  expect(runs).toEqual([
    { text: 'const', className: 'text-syntax-keyword' },
    { text: ' a = ' },
    { text: '1', className: 'text-warning' },
    { text: '\n' },
    { text: 'let', className: 'text-syntax-keyword' },
    { text: '\n\n' },
    // The newline between two comment lines is unstyled: it splits them.
    { text: '// one', className: 'text-muted italic' },
    { text: '\n' },
    { text: '// two', className: 'text-muted italic' },
  ]);
  // Scopes with no colour of their own read as plain text.
  expect(codeRuns([[{ text: 'x', scope: 'params' }, { text: ' y' }]])).toEqual([{ text: 'x y' }]);
});

test('a highlight is kept for the next mount; plain text is never kept', () => {
  const code = 'const answer = 42;\n'.repeat(5);
  expect(cachedCodeRuns(code, 'typescript')).toBeUndefined();
  const runs = highlightCodeRuns(code, 'typescript');
  expect(runs.map((run) => run.text).join('')).toBe(code);
  expect(cachedCodeRuns(code, 'typescript')).toBe(runs);
  expect(cachedCodeRuns(code, 'javascript')).toBeUndefined();
  expect(highlightCodeRuns(code, 'plaintext')).toEqual([{ text: code }]);
  expect(cachedCodeRuns(code, 'plaintext')).toBeUndefined();
});

test('the cache drops its least recently used highlights first', () => {
  const codes = Array.from({ length: 65 }, (_, index) => `let v${index} = ${index};`);
  for (const code of codes.slice(0, 64)) highlightCodeRuns(code, 'typescript');
  // Touch the oldest, so the second oldest goes when one more arrives.
  expect(cachedCodeRuns(codes[0], 'typescript')).toBeDefined();
  highlightCodeRuns(codes[64], 'typescript');
  expect(cachedCodeRuns(codes[0], 'typescript')).toBeDefined();
  expect(cachedCodeRuns(codes[1], 'typescript')).toBeUndefined();
});

test('small blocks colour while they render; long or many-line ones later', () => {
  expect(isSmallSnippet('x\n'.repeat(39))).toBe(true);
  expect(isSmallSnippet('x\n'.repeat(40))).toBe(false);
  expect(isSmallSnippet('x'.repeat(2_001))).toBe(false);
});
