import { fetch as expoFetch } from 'expo/fetch';
import { plainTunnel } from './plainTunnel';

/**
 * `expo/fetch` as a standard `fetch`: unlike React Native's XHR-based global
 * it honours `redirect: 'error'` (a security control in the protocol layer)
 * and streams response bodies. Passed as `fetchImpl` wherever the protocol
 * accepts one.
 */
export const nativeFetch: typeof fetch = plainTunnel.wrapFetch((input, init) => expoFetch(input, init));

/** React Native's `WebSocket`, through the plain tunnel where iOS needs it (`platform/plainTunnel.ts`). */
export const nativeWebSocket: typeof WebSocket = plainTunnel.wrapWebSocket(WebSocket);
