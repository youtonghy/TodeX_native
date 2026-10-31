import { fetch as expoFetch } from 'expo/fetch';

/**
 * `expo/fetch` as a standard `fetch`: unlike React Native's XHR-based global
 * it honours `redirect: 'error'` (a security control in the protocol layer)
 * and streams response bodies. Passed as `fetchImpl` wherever the protocol
 * accepts one.
 */
export const nativeFetch: typeof fetch = (input, init) => expoFetch(input, init);
