import { fetch as expoFetch } from 'expo/fetch';
import { PERF_PROBE, perfMark } from '../dev/jsBlockProbe';
import { plainTunnel } from './plainTunnel';

const RELAYED = /\/v2\/mesh\/relay\/[^/]+\/[^/]+(\/[^?#]*)?/;

/**
 * What a request is in a `[perf]` line: its path, and for a relayed one the
 * path at the target after `relay`. Never the address or the relay ticket.
 */
export function perfRequestName(input: RequestInfo | URL): string {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  let path: string;
  try {
    path = new URL(raw).pathname;
  } catch {
    return 'request';
  }
  const relayed = RELAYED.exec(path);
  return relayed ? `relay ${relayed[1] || '/'}` : path;
}

/**
 * With the probe on, logs each request's time until its response head
 * (`[perf] net <path> <status> <ms> ms`): the network's share of a load,
 * which a sealed request's total less this is the phone's (sealing, opening,
 * parsing). Reading the body is not included.
 */
function timed(base: typeof fetch): typeof fetch {
  if (!PERF_PROBE) return base;
  return async (input, init) => {
    const since = performance.now();
    const name = perfRequestName(input);
    try {
      const response = await base(input, init);
      perfMark(`net ${name} ${response.status}`, since);
      return response;
    } catch (error) {
      perfMark(`net ${name} failed`, since);
      throw error;
    }
  };
}

/**
 * `expo/fetch` as a standard `fetch`: unlike React Native's XHR-based global
 * it honours `redirect: 'error'` (a security control in the protocol layer)
 * and streams response bodies. Passed as `fetchImpl` wherever the protocol
 * accepts one.
 */
export const nativeFetch: typeof fetch = timed(plainTunnel.wrapFetch((input, init) => expoFetch(input, init)));

/** React Native's `WebSocket`, through the plain tunnel where iOS needs it (`platform/plainTunnel.ts`). */
export const nativeWebSocket: typeof WebSocket = plainTunnel.wrapWebSocket(WebSocket);
