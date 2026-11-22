import { Platform } from 'react-native';
import { PlainTunnel, type PlainTunnelNative } from '../../modules/plain-tunnel';

/**
 * iOS App Transport Security lets `URLSession` (and so `fetch` and
 * `WebSocket`) speak plain HTTP to local addresses only
 * (`NSAllowsLocalNetworking`). A backend at a public address over `http://`
 * (a cloud server behind 1:1 NAT, pinned in a device group) is reached
 * through `modules/plain-tunnel` instead: a 127.0.0.1 listener that forwards
 * the bytes unchanged. Only the address a request dials changes, at the last
 * moment: profiles, the protocol's loopback rules and the pinned transport
 * key keep seeing the real address, and the sealed transport still
 * authenticates and encrypts everything.
 */

type Target = { host: string; port: number };

export type PlainTunnelDeps = {
  os: string;
  native: Pick<PlainTunnelNative, 'open'> | null;
};

/** Whether ATS treats `hostname` as local (no tunnel needed): loopback,
 * private and link-local addresses, `.local` names and unqualified names. */
export function isAtsLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.localhost')) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (host.includes(':')) {
    return host === '::1' || /^fe[89ab]/.test(host) || /^f[cd]/.test(host);
  }
  // An unqualified name (no dot) resolves on the local network.
  return !host.includes('.');
}

/** The backend address `url` dials when it needs the tunnel on this platform, else null. */
export function tunnelTarget(url: string, deps: PlainTunnelDeps): Target | null {
  if (deps.os !== 'ios' || !deps.native) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'ws:') return null;
  if (!parsed.hostname || isAtsLocalHost(parsed.hostname)) return null;
  return { host: parsed.hostname.replace(/^\[|\]$/g, ''), port: parsed.port ? Number(parsed.port) : 80 };
}

/** `url` aimed at the tunnel's loopback port; path, query and scheme kept. */
export function throughTunnel(url: string, localPort: number): string {
  const parsed = new URL(url);
  parsed.hostname = '127.0.0.1';
  parsed.port = String(localPort);
  return parsed.toString();
}

/**
 * `fetch` and `WebSocket` that take the tunnel where they need it. `fetch`
 * opens it (asking the native side each time, which also replaces a
 * listener iOS took down while the app was suspended) and remembers the
 * port; `WebSocket`'s constructor is synchronous, so it uses the remembered
 * one. A link always fetches (policy, version) before it opens its socket.
 */
export function createPlainTunnel(deps: PlainTunnelDeps) {
  const ports = new Map<string, number>();
  const keyOf = (target: Target) => `${target.host}|${target.port}`;

  const open = async (target: Target): Promise<number> => {
    const port = await deps.native!.open(target.host, target.port);
    ports.set(keyOf(target), port);
    return port;
  };

  const wrapFetch = (base: typeof fetch): typeof fetch => async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    const target = url ? tunnelTarget(url, deps) : null;
    if (!url || !target) return base(input, init);
    return base(throughTunnel(url, await open(target)), init);
  };

  const wrapWebSocket = (Base: typeof WebSocket): typeof WebSocket => {
    class TunnelWebSocket extends Base {
      constructor(url: string | URL, protocols?: string | string[], ...rest: unknown[]) {
        const href = typeof url === 'string' ? url : url.href;
        const target = tunnelTarget(href, deps);
        const port = target ? ports.get(keyOf(target)) : undefined;
        // Without a port yet the socket goes direct (and ATS refuses it); the
        // link's next attempt fetches first and finds the tunnel open.
        if (target && port === undefined) void open(target).catch(() => undefined);
        super(target && port !== undefined ? throughTunnel(href, port) : href, protocols, ...(rest as []));
      }
    }
    return TunnelWebSocket;
  };

  return { wrapFetch, wrapWebSocket };
}

export const plainTunnel = createPlainTunnel({ os: Platform.OS, native: PlainTunnel });
