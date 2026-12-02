/**
 * The Files tab's save-conflict merge and excerpts, ported from the
 * desktop's `WorkspaceFilePreview` (`session/helpers.ts`
 * `buildConflictMergeDocument` / `conflictMarkersRemain`, `lib/selection.ts`
 * `lineRangeForOffsets`, and `WorkbenchPanel`'s `addReferenceToChat` naming).
 */

/**
 * A git-style conflict document for the manual merge: the local edits and
 * the backend's latest text between `<<<<<<< local … ======= … >>>>>>> remote`
 * markers, which the user removes before adopting the result.
 */
export function buildConflictMergeDocument(local: string, remote: string, localLabel: string, remoteLabel: string): string {
  return [`<<<<<<< ${localLabel}`, local, '=======', remote, `>>>>>>> ${remoteLabel}`].join('\n');
}

/** A merged document can only be adopted once every marker line is removed. */
export function conflictMarkersRemain(text: string): boolean {
  return text.split('\n').some((line) => line.startsWith('<<<<<<<') || line.startsWith('>>>>>>>') || line.trim() === '=======');
}

export type TextLineRange = { lineStart: number; lineEnd: number };

/** The 1-based lines a selection of `text` from `start` to `end` covers. */
export function lineRangeForOffsets(text: string, start: number, end: number): TextLineRange {
  const from = Math.max(0, Math.min(start, end));
  const to = Math.max(start, end);
  // A selection ending right after a line break does not take the next line.
  const last = to > from && text[to - 1] === '\n' ? to - 1 : to;
  const lineStart = text.slice(0, from).split('\n').length;
  const lineEnd = text.slice(0, Math.max(from, last)).split('\n').length;
  return { lineStart, lineEnd };
}

/** `name:3` or `name:3-7`, the desktop's reference name for a file excerpt. */
export function excerptName(path: string, range: TextLineRange): string {
  const name = path.split(/[\\/]/).pop() || path;
  return `${name}:${range.lineStart}${range.lineEnd !== range.lineStart ? `-${range.lineEnd}` : ''}`;
}

/**
 * The text a file excerpt adds to the composer: its heading (the file and
 * lines) and the selected text in a fence long enough for any backticks in
 * it. The desktop attaches the excerpt as a reference capsule; the phone's
 * composer takes text, so it goes in as Markdown.
 */
export function excerptMarkdown(heading: string, path: string, text: string, language = ''): string {
  const longest = Math.max(0, ...Array.from(text.matchAll(/`+/g), (match) => match[0].length));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${heading} (${path})\n${fence}${language}\n${text.replace(/\n$/, '')}\n${fence}`;
}

/** Workspace files the Browser tab opens as pages (the desktop's `workspaceLinkTarget` `browser-file`). */
export function isWebFile(path: string): boolean {
  const name = path.split('/').pop() ?? '';
  const extension = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  return extension === 'html' || extension === 'htm' || extension === 'xhtml' || extension === 'svg';
}
