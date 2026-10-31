/**
 * A WHATWG-conformant UTF-8 `TextDecoder` for runtimes whose own one is
 * missing or ignores `fatal` (the protocol relies on `fatal: true` to reject
 * malformed JSON from the backend). Only one-shot `decode()` is supported;
 * nothing in the app streams.
 */
export class Utf8Decoder {
  readonly encoding = 'utf-8';
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;

  constructor(label = 'utf-8', options: { fatal?: boolean; ignoreBOM?: boolean } = {}) {
    const normalized = label.trim().toLowerCase();
    if (normalized !== 'utf-8' && normalized !== 'utf8' && normalized !== 'unicode-1-1-utf-8') {
      throw new RangeError(`The "${label}" encoding is not supported`);
    }
    this.fatal = options.fatal === true;
    this.ignoreBOM = options.ignoreBOM === true;
  }

  decode(input?: ArrayBuffer | ArrayBufferView, options?: { stream?: boolean }): string {
    if (options?.stream) throw new TypeError('Streaming decode is not supported');
    const bytes = input === undefined
      ? new Uint8Array(0)
      : input instanceof ArrayBuffer
        ? new Uint8Array(input)
        : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    let index = !this.ignoreBOM && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
    const units: number[] = [];
    let out = '';
    const flush = () => {
      out += String.fromCharCode(...units);
      units.length = 0;
    };
    const fail = () => {
      if (this.fatal) throw new TypeError('The encoded data was not valid utf-8');
      units.push(0xfffd);
    };
    while (index < bytes.length) {
      const first = bytes[index];
      if (first < 0x80) {
        units.push(first);
        index += 1;
      } else {
        // Per WHATWG: the bounds of the second byte depend on the lead byte, which
        // rules out overlong forms, surrogates and code points past U+10FFFF.
        let needed: number;
        let lower = 0x80;
        let upper = 0xbf;
        let codePoint: number;
        if (first >= 0xc2 && first <= 0xdf) { needed = 1; codePoint = first & 0x1f; }
        else if (first >= 0xe0 && first <= 0xef) {
          needed = 2; codePoint = first & 0x0f;
          if (first === 0xe0) lower = 0xa0;
          if (first === 0xed) upper = 0x9f;
        } else if (first >= 0xf0 && first <= 0xf4) {
          needed = 3; codePoint = first & 0x07;
          if (first === 0xf0) lower = 0x90;
          if (first === 0xf4) upper = 0x8f;
        } else {
          fail();
          index += 1;
          continue;
        }
        let consumed = 1;
        let valid = true;
        for (; consumed <= needed; consumed += 1) {
          const next = bytes[index + consumed];
          if (next === undefined || next < lower || next > upper) { valid = false; break; }
          codePoint = (codePoint << 6) | (next & 0x3f);
          lower = 0x80;
          upper = 0xbf;
        }
        if (!valid) {
          // The offending byte starts the next sequence.
          fail();
          index += consumed;
          continue;
        }
        index += consumed;
        if (codePoint > 0xffff) {
          const offset = codePoint - 0x10000;
          units.push(0xd800 + (offset >> 10), 0xdc00 + (offset & 0x3ff));
        } else {
          units.push(codePoint);
        }
      }
      if (units.length >= 8192) flush();
    }
    flush();
    return out;
  }
}
