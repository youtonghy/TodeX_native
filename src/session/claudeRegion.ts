/**
 * Claude Code's region preflight (TodeX_backend docs/API.md: `403
 * CLAUDE_REGION_UNSUPPORTED` with a two-letter `region`, `503
 * CLAUDE_REGION_UNVERIFIED`; `server.error` on the socket, `turn.failed` for
 * a started turn). Ported from the desktop's `session/claudeRegion.ts`: the
 * chat explains the block instead of showing the raw error.
 */

export type ClaudeRegionBlock =
  | { kind: 'unsupported'; region?: string }
  | { kind: 'unverified' }
  | { kind: 'upgrade' };

/**
 * The backend's message for an unsupported region. A socket command's
 * rejection here carries it as `[CODE] message` (`BackendLink`), the
 * desktop's without the prefix.
 */
const UNSUPPORTED_MESSAGE = /^(?:\[[A-Z_]+\] )?Claude Code is not available in the detected region \(([A-Z]{2})\)$/;

const field = (value: object, key: string): unknown => (key in value ? (value as Record<string, unknown>)[key] : undefined);

/** Accepts daemon codes from event payloads, command rejections (`ProtocolCommandError.code`) and HTTP errors. */
export function claudeRegionError(error: unknown): ClaudeRegionBlock | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = field(error, 'backendCode') ?? field(error, 'code');
  const region = field(error, 'region');
  const message = field(error, 'message');
  switch (code) {
    case 'CLAUDE_REGION_UNSUPPORTED': {
      const safeRegion = typeof region === 'string' && /^[A-Z]{2}$/.test(region)
        ? region : typeof message === 'string' ? UNSUPPORTED_MESSAGE.exec(message)?.[1] : undefined;
      return safeRegion ? { kind: 'unsupported', region: safeRegion } : { kind: 'unsupported' };
    }
    case 'CLAUDE_REGION_UNVERIFIED': return { kind: 'unverified' };
    default: return undefined;
  }
}

/**
 * Whether Claude Code may run on a backend at all: one without the region
 * preflight must be upgraded first, and without the agent's descriptor the
 * region is unverified. Other agents are never blocked.
 */
export function claudeRegionCapability(
  provider: string | undefined,
  descriptors: readonly { id: string; capabilities: { claudeRegionPreflight?: boolean } }[] | undefined,
): 'unverified' | 'upgrade' | undefined {
  if (provider !== 'claude-code') return undefined;
  const descriptor = descriptors?.find((item) => item.id === provider);
  if (!descriptor) return 'unverified';
  return descriptor.capabilities.claudeRegionPreflight === true ? undefined : 'upgrade';
}
