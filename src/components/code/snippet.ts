import { perfTime } from '../../dev/jsBlockProbe';
import { highlightLines, type CodeToken, type HighlightLanguage } from './highlight';

/** Theme colours for highlight.js scopes (the first segment decides: `title.function` → `title`). */
const SCOPE_CLASSES: Record<string, string> = {
  keyword: 'text-syntax-keyword',
  'selector-tag': 'text-syntax-keyword',
  tag: 'text-syntax-keyword',
  doctag: 'text-syntax-keyword',
  'meta-keyword': 'text-syntax-keyword',
  string: 'text-success',
  regexp: 'text-success',
  addition: 'text-success',
  'template-tag': 'text-success',
  'template-variable': 'text-success',
  number: 'text-warning',
  literal: 'text-warning',
  symbol: 'text-warning',
  bullet: 'text-warning',
  link: 'text-warning',
  type: 'text-destructive',
  built_in: 'text-destructive',
  deletion: 'text-destructive',
  'selector-class': 'text-destructive',
  comment: 'text-muted italic',
  quote: 'text-muted italic',
  meta: 'text-muted',
  title: 'font-semibold',
  section: 'font-semibold',
  name: 'font-semibold',
  strong: 'font-semibold',
  emphasis: 'italic',
};

export function scopeClass(scope: string | undefined): string | undefined {
  if (!scope) return undefined;
  return SCOPE_CLASSES[scope] ?? SCOPE_CLASSES[scope.split('.')[0]];
}

/** A stretch of a code block in one style; `className` unset is the block's own text style. */
export type CodeRun = { text: string; className?: string };

/**
 * Highlighted lines as the fewest runs: neighbours of one style merge, across
 * lines too. Every styled run costs a text component (Uniwind's, with its
 * hooks) and unstyled ones none, so a large block renders a fraction of the
 * components one per line and token would.
 */
export function codeRuns(lines: readonly (readonly CodeToken[])[]): CodeRun[] {
  const runs: CodeRun[] = [];
  const add = (text: string, className: string | undefined) => {
    const last = runs[runs.length - 1];
    if (last && last.className === className) last.text += text;
    else runs.push(className ? { text, className } : { text });
  };
  lines.forEach((tokens, line) => {
    if (line) add('\n', undefined);
    for (const token of tokens) add(token.text, scopeClass(token.scope));
  });
  return runs;
}

/** Blocks up to this size colour while they render; bigger ones show their text first and colour a moment later. */
const SMALL_SNIPPET_CHARS = 2_000;
const SMALL_SNIPPET_LINES = 40;

export function isSmallSnippet(code: string): boolean {
  if (code.length > SMALL_SNIPPET_CHARS) return false;
  let lines = 1;
  for (let index = code.indexOf('\n'); index >= 0; index = code.indexOf('\n', index + 1)) {
    lines += 1;
    if (lines > SMALL_SNIPPET_LINES) return false;
  }
  return true;
}

// Runs are kept across mounts: a reply scrolled out of the list's window and
// back, or a conversation opened again, colours without highlighting again.
const CACHE_ENTRIES = 64;
const CACHE_CHARS = 1_000_000;
const cache = new Map<string, CodeRun[]>();
let cachedChars = 0;

const cacheKey = (code: string, language: HighlightLanguage) => `${language}\u0000${code}`;

/** The runs highlighted before for this code, if still kept. */
export function cachedCodeRuns(code: string, language: HighlightLanguage): CodeRun[] | undefined {
  const key = cacheKey(code, language);
  const runs = cache.get(key);
  if (runs) {
    // Most recently used last.
    cache.delete(key);
    cache.set(key, runs);
  }
  return runs;
}

/** Highlights the code into runs and keeps them (plain text is not kept: it costs nothing to split). */
export function highlightCodeRuns(code: string, language: HighlightLanguage): CodeRun[] {
  if (language === 'plaintext') return [{ text: code }];
  const runs = cachedCodeRuns(code, language)
    ?? perfTime(`code highlight ${code.length} chars`, () => codeRuns(highlightLines(code, language)));
  const key = cacheKey(code, language);
  if (!cache.has(key) && code.length <= CACHE_CHARS) {
    cache.set(key, runs);
    cachedChars += key.length;
    for (const [oldest] of cache) {
      if (cache.size <= CACHE_ENTRIES && cachedChars <= CACHE_CHARS) break;
      cachedChars -= oldest.length;
      cache.delete(oldest);
    }
  }
  return runs;
}

/** Per-line merged runs for virtualised file previews (`CodeView`), avoiding a Uniwind Text per token. */
export function codeLineRuns(lines: readonly (readonly CodeToken[])[]): CodeRun[][] {
  return lines.map((tokens) => {
    const runs: CodeRun[] = [];
    for (const token of tokens) {
      const className = scopeClass(token.scope);
      const last = runs[runs.length - 1];
      if (last && last.className === className) last.text += token.text;
      else runs.push(className ? { text: token.text, className } : { text: token.text });
    }
    return runs;
  });
}

const LINE_CACHE_ENTRIES = 24;
const LINE_CACHE_CHARS = 1_000_000;
const lineCache = new Map<string, CodeRun[][]>();
let cachedLineChars = 0;

/** Cached per-line merged runs for a whole file, if still kept. */
export function cachedCodeLineRuns(code: string, language: HighlightLanguage): CodeRun[][] | undefined {
  const key = cacheKey(code, language);
  const runs = lineCache.get(key);
  if (runs) {
    lineCache.delete(key);
    lineCache.set(key, runs);
  }
  return runs;
}

/** Highlights a whole file into per-line merged runs and keeps them in an LRU cache. */
export function highlightCodeLineRuns(code: string, language: HighlightLanguage): CodeRun[][] {
  if (language === 'plaintext') return code.split('\n').map((line) => (line ? [{ text: line }] : []));
  const runs = cachedCodeLineRuns(code, language)
    ?? perfTime(`code file highlight ${code.length} chars`, () => codeLineRuns(highlightLines(code, language)));
  const key = cacheKey(code, language);
  if (!lineCache.has(key) && code.length <= LINE_CACHE_CHARS) {
    lineCache.set(key, runs);
    cachedLineChars += key.length;
    for (const [oldest] of lineCache) {
      if (lineCache.size <= LINE_CACHE_ENTRIES && cachedLineChars <= LINE_CACHE_CHARS) break;
      cachedLineChars -= oldest.length;
      lineCache.delete(oldest);
    }
  }
  return runs;
}

/** Test hook: forgets every kept highlight. */
export function clearCodeRunCache(): void {
  cache.clear();
  cachedChars = 0;
  lineCache.clear();
  cachedLineChars = 0;
}
