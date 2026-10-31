/**
 * Runtime gaps the shared protocol layer needs filled on Hermes. Imported
 * first by the root layout: protocol modules create their `TextDecoder`s at
 * load time. Each gap is detected by behaviour, not assumed, and
 * `appliedPolyfills` records what was installed (the diagnostics screen shows
 * it).
 */
import { getRandomValues, randomUUID } from 'expo-crypto';
import { setupURLPolyfill } from 'react-native-url-polyfill';
import { Utf8Decoder } from './utf8Decoder';

export const appliedPolyfills: string[] = [];

type CryptoGlobal = { crypto?: Partial<Crypto> };

function installCrypto(): void {
  const target = globalThis as CryptoGlobal;
  if (!target.crypto) target.crypto = {};
  const crypto = target.crypto;
  if (typeof crypto.getRandomValues !== 'function') {
    crypto.getRandomValues = getRandomValues as Crypto['getRandomValues'];
    appliedPolyfills.push('crypto.getRandomValues');
  }
  if (typeof crypto.randomUUID !== 'function') {
    crypto.randomUUID = randomUUID as Crypto['randomUUID'];
    appliedPolyfills.push('crypto.randomUUID');
  }
}

/** A native decoder must exist, honour `fatal` and decode UTF-8 correctly. */
function nativeDecoderWorks(): boolean {
  if (typeof TextDecoder !== 'function') return false;
  try {
    if (new TextDecoder().decode(new Uint8Array([0xe4, 0xbd, 0xa0, 0xf0, 0x9f, 0x98, 0x80])) !== '你😀') return false;
    new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xff]));
    return false;
  } catch {
    return true;
  }
}

function installTextDecoder(): void {
  if (nativeDecoderWorks()) return;
  (globalThis as { TextDecoder?: unknown }).TextDecoder = Utf8Decoder;
  appliedPolyfills.push('TextDecoder');
}

/** The protocol reads URL parts and sets `protocol` and `search`. */
function nativeUrlWorks(): boolean {
  try {
    const url = new URL('http://user@example.test:7345/base/path?a=1#h');
    if (url.hostname !== 'example.test' || url.port !== '7345' || url.pathname !== '/base/path'
      || url.searchParams.get('a') !== '1' || url.username !== 'user') return false;
    url.protocol = 'ws:';
    url.search = '?b=2';
    return url.toString() === 'ws://user@example.test:7345/base/path?b=2#h'
      && new URL('../v2', 'http://h/base/x').toString() === 'http://h/v2';
  } catch {
    return false;
  }
}

function installUrl(): void {
  if (nativeUrlWorks()) return;
  setupURLPolyfill();
  appliedPolyfills.push('URL');
}

/** The protocol throws and checks `DOMException` named `AbortError` on cancelled requests. */
function installDomException(): void {
  if (typeof globalThis.DOMException === 'function') return;
  class DOMExceptionPolyfill extends Error {
    constructor(message = '', name = 'Error') {
      super(message);
      this.name = name;
    }
  }
  (globalThis as { DOMException?: unknown }).DOMException = DOMExceptionPolyfill;
  appliedPolyfills.push('DOMException');
}

installCrypto();
installTextDecoder();
installUrl();
installDomException();
