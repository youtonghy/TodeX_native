import { parseMarkdownBlocks } from '@todex/protocol/markdown';
import { endsInOpenFence, keepMarkdownBlocks, markdownBlocks, replyParts, sameBlock } from './markdownBlocks';

const long = (seed: string) => `${seed}\n\n${'p'.repeat(5_000)}`;

test('a final long text is kept, a growing one is parsed every time', () => {
  const kept = long('kept');
  expect(markdownBlocks(kept)).toBe(markdownBlocks(kept));
  const growing = long('growing');
  const first = markdownBlocks(growing, false);
  expect(markdownBlocks(growing, false)).not.toBe(first);
  // Once final, the blocks parsed while it grew are kept as they are.
  keepMarkdownBlocks(growing, first);
  expect(markdownBlocks(growing)).toBe(first);
});

test('the kept blocks are bounded by characters as well as by count', () => {
  const huge = (index: number) => `${index}\n\n${'h'.repeat(300_000)}`;
  const firstBlocks = markdownBlocks(huge(0));
  for (let index = 1; index < 4; index += 1) markdownBlocks(huge(index));
  // Four texts of 300 KB pass the 1,000,000-character budget: the oldest went.
  expect(markdownBlocks(huge(0))).not.toBe(firstBlocks);
});

test('runs of blocks keep their boundaries while the last block grows', () => {
  const text = Array.from({ length: 12 }, (_, index) => `${index} ${'a'.repeat(900)}`).join('\n\n');
  const before = replyParts(parseMarkdownBlocks(text));
  const after = replyParts(parseMarkdownBlocks(`${text}${'b'.repeat(4_000)}`));
  expect(before.map((run) => run.length)).toEqual(after.map((run) => run.length));
  expect(before.length).toBeGreaterThan(1);
});

test('an open fence at the end is still being written', () => {
  const open = 'text\n\n```ts\nconst a = 1;';
  expect(endsInOpenFence(open, parseMarkdownBlocks(open))).toBe(true);
  const closed = `${open}\n\`\`\``;
  expect(endsInOpenFence(closed, parseMarkdownBlocks(closed))).toBe(false);
});

test('list items and deep headings with the same text but another state are not the same block', () => {
  const [todo, done, outer, inner, h4, h3] = parseMarkdownBlocks('- [ ] a\n\n- [x] a\n\n- b\n  - b\n\n#### c\n\n### c');
  expect(sameBlock(todo, done)).toBe(false);
  expect(sameBlock(outer, inner)).toBe(false);
  expect(sameBlock(h4, h3)).toBe(false);
  expect(sameBlock(todo, parseMarkdownBlocks('- [ ] a')[0])).toBe(true);
});
