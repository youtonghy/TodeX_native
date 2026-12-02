import { parseMarkdownBlocks, type MarkdownBlock } from '@todex/protocol/markdown';
import { perfTime } from '../dev/jsBlockProbe';

// Long replies keep their blocks across mounts: one scrolled out of the chat's
// window and back, or opened again, is not parsed again. Short ones parse in
// no time and are not kept. Text still growing (a streaming reply) is not
// kept either: every delta is a new text, and each would push out a finished
// reply. Bounded by count and by characters, like code highlights
// (`components/code/snippet.ts`).
export const KEEP_BLOCKS_FROM = 4_000;
const KEPT_ENTRIES = 32;
const KEPT_CHARS = 1_000_000;
const kept = new Map<string, MarkdownBlock[]>();
let keptChars = 0;

/** The protocol's blocks for `text`; `keep: false` for text that is still growing. */
export function markdownBlocks(text: string, keep = true): MarkdownBlock[] {
  if (text.length < KEEP_BLOCKS_FROM) return parseMarkdownBlocks(text);
  const hit = kept.get(text);
  if (hit) {
    // Most recently used last.
    kept.delete(text);
    kept.set(text, hit);
    return hit;
  }
  const blocks = perfTime(`markdown parse ${text.length} chars`, () => parseMarkdownBlocks(text));
  if (keep) keepMarkdownBlocks(text, blocks);
  return blocks;
}

/** Keeps blocks parsed for `text` while it was still growing, now that it is final. */
export function keepMarkdownBlocks(text: string, blocks: MarkdownBlock[]): void {
  if (text.length < KEEP_BLOCKS_FROM || text.length > KEPT_CHARS || kept.has(text)) return;
  kept.set(text, blocks);
  keptChars += text.length;
  for (const [oldest] of kept) {
    if (kept.size <= KEPT_ENTRIES && keptChars <= KEPT_CHARS) break;
    keptChars -= oldest.length;
    kept.delete(oldest);
  }
}

/** The text ends inside a code fence: a streaming reply has not closed it yet. */
export function endsInOpenFence(text: string, blocks: readonly MarkdownBlock[]): boolean {
  return blocks[blocks.length - 1]?.type === 'codeblock' && !/(?:^|\n)[ \t]*(?:`{3,}|~{3,})[ \t]*$/.test(text.trimEnd());
}

/** Blocks are parsed afresh for every text: the same content renders the same. */
export function sameBlock(a: MarkdownBlock, b: MarkdownBlock): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'codeblock': return b.type === 'codeblock' && a.code === b.code && a.language === b.language;
    case 'h3': return b.type === 'h3' && a.text === b.text && a.level === b.level;
    case 'bullet': return b.type === 'bullet' && a.text === b.text && a.depth === b.depth && a.checked === b.checked;
    case 'ordered': return b.type === 'ordered' && a.text === b.text && a.ordinal === b.ordinal && a.depth === b.depth && a.checked === b.checked;
    case 'rule': return true;
    case 'table': return b.type === 'table' && sameCells([a.header, ...a.rows], [b.header, ...b.rows]);
    default: return 'text' in b && a.text === b.text;
  }
}

function sameCells(a: readonly (readonly string[])[], b: readonly (readonly string[])[]): boolean {
  return a.length === b.length && a.every((row, index) => row.length === b[index].length && row.every((cell, column) => cell === b[index][column]));
}

export function sameBlocks(a: readonly MarkdownBlock[], b: readonly MarkdownBlock[]): boolean {
  return a === b || (a.length === b.length && a.every((block, index) => sameBlock(block, b[index])));
}

/** About how much text a block shows, for sizing rows. */
export function blockChars(block: MarkdownBlock): number {
  switch (block.type) {
    case 'codeblock': return block.code.length;
    case 'rule': return 1;
    case 'table': return [block.header, ...block.rows].reduce((sum, row) => row.reduce((cells, cell) => cells + cell.length, sum), 0);
    default: return block.text.length;
  }
}

// A reply this long is split into list rows of about `PART_CHARS` each, so the
// chat mounts and lays out the rows on screen instead of all of it: a 74 KB
// reply was one row whose first frame mounted every block (650+ ms in a new
// process on the Android simulator), and stayed mounted while scrolled away.
export const SPLIT_REPLY_FROM = 6_000;
const PART_CHARS = 2_500;

/**
 * `blocks` in consecutive runs of about `PART_CHARS`. A run ends once it holds
 * that much, so where one ends depends only on the blocks before it: while a
 * reply streams (only its last block grows) the earlier runs stay as they are.
 * A single larger block is a run of its own.
 */
export function replyParts(blocks: readonly MarkdownBlock[]): MarkdownBlock[][] {
  const parts: MarkdownBlock[][] = [];
  let current: MarkdownBlock[] = [];
  let chars = 0;
  for (const block of blocks) {
    if (current.length && chars >= PART_CHARS) {
      parts.push(current);
      current = [];
      chars = 0;
    }
    current.push(block);
    chars += blockChars(block);
  }
  if (current.length) parts.push(current);
  return parts;
}
