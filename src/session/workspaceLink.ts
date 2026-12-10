import { isLoopbackUrl } from '@todex/protocol/loopback';

export type WorkspaceLinkTarget =
  | { kind: 'browser-url'; url: string }
  | { kind: 'browser-file'; filePath: string }
  | { kind: 'file'; filePath: string }
  | null;

export function normalizeWorkspacePath(path: string): string {
  const prefix = path.startsWith('/') ? '/' : '';
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const normalized: string[] = [];
  for (const part of parts) {
    if (part === '.') continue;
    if (part === '..') normalized.pop();
    else normalized.push(part);
  }
  return `${prefix}${normalized.join('/')}` || prefix || '.';
}

/**
 * The absolute path of a `file:` URL, without its `#L10-L20` fragment; null
 * for another host's file or a malformed escape (ported from desktop's `fileUrlPath`).
 */
export function fileUrlPath(url: URL): string | null {
  if (url.host) return null;
  try {
    // Windows drives: `file:///C:/x` has the pathname `/C:/x`.
    return decodeURIComponent(url.pathname).replace(/^\/(?=[A-Za-z]:\/)/, '');
  } catch {
    return null;
  }
}

/**
 * Classifies a Markdown link target against the conversation's workspace and
 * preview support (ported from desktop's `workspaceLinkTarget`).
 */
export function workspaceLinkTarget(
  href: string | undefined,
  workspacePath: string | undefined,
  options: { previewSupported?: boolean } = {},
): WorkspaceLinkTarget {
  if (!href?.trim()) return null;
  const raw = href.trim();
  const previewSupported = options.previewSupported !== false;
  try {
    const parsed = new URL(raw);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && previewSupported && isLoopbackUrl(parsed)) {
      return { kind: 'browser-url', url: parsed.toString() };
    }
    if (parsed.protocol === 'file:') {
      if (!workspacePath) return null;
      const filePath = fileUrlPath(parsed);
      return filePath ? { kind: 'file', filePath } : null;
    }
    return null;
  } catch {
    // Relative and absolute workspace paths are handled below.
  }
  if (!workspacePath) return null;
  const pathPart = raw.split(/[?#]/, 1)[0];
  if (!pathPart) return null;
  let decodedPath = pathPart;
  try {
    decodedPath = decodeURIComponent(pathPart);
  } catch {
    return null;
  }
  const root = normalizeWorkspacePath(workspacePath).replace(/\/$/, '');
  const candidate = normalizeWorkspacePath(decodedPath.startsWith('/') ? decodedPath : `${root}/${decodedPath}`);
  if (candidate !== root && !candidate.startsWith(`${root}/`)) return null;
  const extension = candidate.split('/').pop()?.split('.').pop()?.toLowerCase() || '';
  if (extension === 'html' || extension === 'htm' || extension === 'xhtml' || extension === 'svg') {
    return { kind: 'browser-file', filePath: candidate };
  }
  return { kind: 'file', filePath: candidate };
}
