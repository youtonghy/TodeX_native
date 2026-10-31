import { inspectServerUrl } from '@todex/protocol/connectionProbe';
import { parseBackendDeployment, type BackendDeployment } from '@todex/protocol/pathMapping';
import { buildHttpUrl } from '@todex/protocol/todex';

export type ReachabilityResult =
  | { ok: true; origin: string; version: string; deployment: BackendDeployment }
  | { ok: false; origin: string; reason: 'invalid_url' | 'unreachable' | 'not_todex' };

const TIMEOUT_MS = 6000;
const MAX_BODY_BYTES = 16_384;

/**
 * Before a backend is added: is the address valid, and does a TodeX backend
 * answer there? Reads only `/v2/version`, a bootstrap route the backend
 * serves without pairing (pairing itself uses the same allow-list).
 */
export async function checkBackendReachable(
  rawUrl: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<ReachabilityResult> {
  const { origin, error } = inspectServerUrl(rawUrl);
  if (error || !rawUrl.trim()) return { ok: false, origin, reason: 'invalid_url' };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS);
  try {
    const response = await (options.fetchImpl ?? fetch)(buildHttpUrl(origin, '/v2/version'), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok || Number(response.headers.get('content-length')) > MAX_BODY_BYTES) {
      return { ok: false, origin, reason: 'not_todex' };
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > MAX_BODY_BYTES) return { ok: false, origin, reason: 'not_todex' };
    const body = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    const record = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    if (!record || typeof record.version !== 'string') return { ok: false, origin, reason: 'not_todex' };
    return { ok: true, origin, version: record.version, deployment: parseBackendDeployment(record.deployment) };
  } catch (cause) {
    // Unparsable JSON means something else answered; anything else (network
    // error, timeout) means nothing did.
    return { ok: false, origin, reason: cause instanceof SyntaxError ? 'not_todex' : 'unreachable' };
  } finally {
    clearTimeout(timeout);
  }
}
