import { Utf8Decoder } from './utf8Decoder';

/** Deterministic pseudo-random bytes, biased toward multi-byte lead bytes and continuations. */
function randomBytes(seed: number, length: number): Uint8Array {
  let state = seed;
  const next = () => (state = (state * 1103515245 + 12345) & 0x7fffffff);
  const pool = [0x00, 0x41, 0x7f, 0x80, 0xbf, 0xc0, 0xc2, 0xdf, 0xe0, 0xed, 0xef, 0xf0, 0xf4, 0xf5, 0xff, 0x9f, 0xa0, 0x8f, 0x90];
  return Uint8Array.from({ length }, () => (next() % 3 === 0 ? next() & 0xff : pool[next() % pool.length]));
}

test('matches the platform decoder on valid text, including astral characters and a BOM', () => {
  const text = '﻿hello 你好 😀 é';
  const bytes = new TextEncoder().encode(text);
  expect(new Utf8Decoder().decode(bytes)).toBe(new TextDecoder().decode(bytes));
  expect(new Utf8Decoder('utf-8', { ignoreBOM: true }).decode(bytes)).toBe(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes));
});

test('replaces and rejects malformed input exactly like the WHATWG decoder', () => {
  for (let seed = 1; seed <= 3000; seed += 1) {
    const bytes = randomBytes(seed, 1 + (seed % 12));
    expect(new Utf8Decoder().decode(bytes)).toBe(new TextDecoder().decode(bytes));
    let platformThrew = false;
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      platformThrew = true;
    }
    const decode = () => new Utf8Decoder('utf-8', { fatal: true }).decode(bytes);
    if (platformThrew) expect(decode).toThrow(TypeError);
    else expect(decode).not.toThrow();
  }
});

test('rejects other encodings and streaming', () => {
  expect(() => new Utf8Decoder('latin1')).toThrow(RangeError);
  expect(() => new Utf8Decoder().decode(new Uint8Array(), { stream: true })).toThrow(TypeError);
});
