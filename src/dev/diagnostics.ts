/**
 * Runtime diagnostics: checks that the JavaScript engine provides what the
 * shared protocol layer needs, and replays a slice of the protocol's shared
 * test vectors (the same files the backend and the protocol unit tests use).
 * Jest runs it under Node; the development-only diagnostics screen runs the
 * same code on the device's Hermes engine.
 */
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { deflateSync, inflateSync, strToU8, strFromU8 } from 'fflate';
import { decodeBase64Url } from '@todex/protocol/deviceAuth';
import { liveTranscriptFileName } from '@todex/protocol/liveTranscript';
import {
  decodeHistoryWrappedKey,
  type HistoryContentStream,
  historyRecipientKeyPairFromSeed,
  openHistoryContent,
  unwrapHistoryKey,
} from '@todex/protocol/historyCrypto';
import { clientHandshake, deriveDevicePairingV3Material, deriveTransportKeys } from '@todex/protocol/secureChannel';
import { highlightLines, type HighlightLanguage } from '../components/code/highlight';
import { maskedSshOutput } from '../components/workbench/format';
import { decodeOsc52, parseOscProgress } from '../session/terminalActivity';
import { arrangeInstant, arrangeMinutesOf, arrangeWeek } from '../session/arrange';
import { backendWallClockToIso } from '@todex/protocol/todex';
import historyVectors from '@todex/protocol-fixtures/history-crypto-v1.json';
import transportVectors from '@todex/protocol-fixtures/transport-v2.json';
import meshVectors from '@todex/protocol-fixtures/mesh-v1.json';
import { meshJoinCodeKey, meshNodeJoinClientProof, verifyMeshChain, type MeshSignedDoc } from '@todex/protocol/mesh';

export type DiagnosticResult = {
  name: string;
  ok: boolean;
  /** How long the check took, for the expensive ones. */
  durationMs?: number;
  detail?: string;
};

type Check = { name: string; timed?: boolean; run: () => void };

function expectEqual(actual: unknown, expected: unknown, what: string): void {
  if (actual !== expected) throw new Error(`${what}: expected ${String(expected)}, got ${String(actual)}`);
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

const checks: Check[] = [
  {
    name: 'crypto.getRandomValues',
    run: () => {
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
      if (bytes.every((byte) => byte === 0)) throw new Error('returned all zero bytes');
    },
  },
  {
    name: 'crypto.randomUUID',
    run: () => {
      const id = globalThis.crypto.randomUUID();
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw new Error(`bad UUID ${id}`);
    },
  },
  {
    name: 'TextDecoder (fatal UTF-8)',
    run: () => {
      expectEqual(new TextDecoder().decode(new Uint8Array([0xe4, 0xbd, 0xa0, 0xf0, 0x9f, 0x98, 0x80])), '你😀', 'decode');
      let threw = false;
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array([0xc0, 0xaf]));
      } catch {
        threw = true;
      }
      if (!threw) throw new Error('fatal decoder accepted an overlong sequence');
    },
  },
  {
    name: 'TextEncoder (UTF-8, pasted text uploads)',
    run: () => {
      expectEqual(Array.from(new TextEncoder().encode('你😀')).join(','), '228,189,160,240,159,152,128', 'encode');
    },
  },
  {
    name: 'Control-character class in a regex (side chat transcript file names)',
    run: () => {
      // The protocol's `liveTranscriptFileName` strips separators and C0 controls with a `\u0000-\u001f` class.
      expectEqual(liveTranscriptFileName('..修复/登录\u0007:页面'), '修复 登录 页面 (live).md', 'file name');
    },
  },
  {
    name: 'btoa / atob round trip (config sync skill files)',
    run: () => {
      // The protocol's configSync encodes skill files as UTF-8 bytes through btoa / atob.
      let binary = '';
      for (const byte of new TextEncoder().encode('你😀')) binary += String.fromCharCode(byte);
      const encoded = btoa(binary);
      expectEqual(encoded, '5L2g8J+YgA==', 'btoa');
      const decoded = atob(encoded);
      expectEqual(new TextDecoder().decode(Uint8Array.from(decoded, (char) => char.charCodeAt(0))), '你😀', 'atob');
    },
  },
  {
    name: 'terminal OSC 52 clipboard and OSC 9;4 progress',
    run: () => {
      // atob, a fatal UTF-8 TextDecoder and the regexes the terminal tab's activity uses.
      expectEqual(decodeOsc52('c;5L2g8J+YgA=='), '你😀', 'OSC 52 text');
      expectEqual(decodeOsc52('c;?'), null, 'OSC 52 query');
      expectEqual(decodeOsc52('c;/w=='), null, 'OSC 52 invalid UTF-8');
      expectEqual(JSON.stringify(parseOscProgress('4;1;42')), '{"state":1,"value":42}', 'OSC 9;4 progress');
    },
  },
  {
    name: 'arrange week and wall-clock schedule math',
    run: () => {
      const zone = { offsetMinutes: 480 };
      const now = Date.parse('2026-12-08T10:15:00.000Z'); // 18:15 UTC+8
      const week = arrangeWeek(zone, 'zh-CN', now);
      expectEqual(week.days[0]?.name, '周二', 'weekday');
      expectEqual(week.days[0]?.date, 8, 'date');
      const iso = arrangeInstant(week, 19 * 60);
      expectEqual(arrangeMinutesOf(week, iso), 19 * 60, 'round trip minutes');
      expectEqual(backendWallClockToIso('2026-12-08T19:00', zone), '2026-12-08T11:00:00.000Z', 'wall clock iso');
    },
  },
  {
    name: 'URL parts and setters',
    run: () => {
      const url = new URL('http://example.test:7345/base?a=1');
      url.protocol = 'ws:';
      url.search = '?b=2';
      expectEqual(url.toString(), 'ws://example.test:7345/base?b=2', 'url');
      expectEqual(new URL('/v2/ws', 'http://h:1/base/x').toString(), 'http://h:1/v2/ws', 'relative url');
    },
  },
  {
    name: 'natural sort and ANSI stripping (workbench files, Agent SSH)',
    run: () => {
      const names = ['a10', 'B', 'a2'].sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }));
      expectEqual(names.join(','), 'a2,a10,B', 'natural order');
      expectEqual(maskedSshOutput({ output: [{ stream: 'stdout', data: '\x1b[1;32mok\x1b[0m\x1b]0;title\x07' }] }), 'ok', 'ansi');
    },
  },
  {
    name: 'code highlighting grammars (workbench files, Markdown code)',
    run: () => {
      // highlightLines falls back to plain text when a grammar's regex fails, so a missing scope means it did.
      const samples: [HighlightLanguage, string][] = [
        ['typescript', 'const a: number = 1;'], ['python', 'def f():\n    return "x"'], ['rust', 'fn main() { let x = 1; }'],
        ['bash', 'if [ -f x ]; then echo "y"; fi'], ['xml', '<div class="a">b</div>'], ['markdown', '# Title\n`code`'],
        ['json', '{"a": 1}'], ['yaml', 'a: "b"'], ['go', 'func main() { return }'], ['swift', 'let x = "y"'],
      ];
      for (const [language, code] of samples) {
        if (!highlightLines(code, language).some((line) => line.some((token) => token.scope))) throw new Error(`${language}: no highlighting`);
      }
    },
  },
  {
    name: 'DOMException (AbortError)',
    run: () => {
      const error = new DOMException('Aborted', 'AbortError');
      if (!(error instanceof DOMException) || !(error instanceof Error) || error.name !== 'AbortError') throw new Error('unusable DOMException');
    },
  },
  {
    name: 'raw DEFLATE (history frames)',
    run: () => {
      const text = JSON.stringify(Array.from({ length: 50 }, (_, index) => ({ index, text: 'frame' })));
      expectEqual(strFromU8(inflateSync(deflateSync(strToU8(text)))), text, 'round trip');
    },
  },
  {
    // Ed25519 (strict), SHA-256 and HMAC-SHA256 on this engine: device groups.
    name: 'device group roster vector',
    run: () => {
      const chain = verifyMeshChain(meshVectors.chain as MeshSignedDoc[]);
      expectEqual(chain.groupId, meshVectors.groupId, 'group id');
      const code = meshVectors.joinCode;
      expectEqual(meshNodeJoinClientProof(meshJoinCodeKey(code.code), hexToBytes(code.transcriptHash)), code.clientProof, 'join code proof');
    },
  },
  {
    name: 'pairing v3 vector',
    run: () => {
      const vector = transportVectors.pairingV3;
      const material = deriveDevicePairingV3Material({
        requestId: vector.requestId,
        clientSecretKey: hexToBytes(vector.clientSecretKey),
        serverPublic: hexToBytes(vector.serverPublicKey),
        devicePublic: hexToBytes(vector.devicePublicKey),
        clientNonce: hexToBytes(vector.clientNonce),
        transportProtocol: vector.transportProtocol as 'ml-kem-768',
        transportPublicKey: decodeBase64Url(vector.transportPublicKey),
        deviceName: vector.deviceName,
      });
      expectEqual(material.verificationCode, vector.verificationCode, 'verification code');
      expectEqual(bytesToHex(material.wrapKey), vector.wrapKey, 'wrap key');
    },
  },
  ...transportVectors.protocols.map((vector): Check => ({
    name: `transport v2 ${vector.protocol} key schedule`,
    run: () => {
      const keys = deriveTransportKeys({
        label: transportVectors.constants.wsLabel,
        protocol: vector.protocol as 'x25519' | 'ml-kem-768',
        deviceId: vector.ws.deviceId,
        serverStaticPublic: hexToBytes(vector.server.publicKey),
        clientMaterial: hexToBytes(vector.ws.clientMaterial),
        clientNonce: hexToBytes(vector.ws.clientNonce),
        serverNonce: hexToBytes(vector.ws.serverNonce),
        shared: hexToBytes(vector.ws.shared),
      });
      expectEqual(bytesToHex(keys.th), vector.ws.th, 'th');
      expectEqual(bytesToHex(keys.kUp), vector.ws.kUp, 'k_up');
      expectEqual(bytesToHex(keys.kDown), vector.ws.kDown, 'k_down');
    },
  })),
  {
    name: 'ML-KEM-768 decapsulation vector',
    run: () => {
      const vector = transportVectors.protocols.find((entry) => entry.protocol === 'ml-kem-768');
      if (!vector) throw new Error('no ml-kem-768 vector');
      const shared = ml_kem768.decapsulate(hexToBytes(vector.ws.clientMaterial), hexToBytes(vector.server.secretKey));
      expectEqual(bytesToHex(shared), vector.ws.shared, 'shared secret');
    },
  },
  {
    name: 'ML-KEM-768 client handshake (per connection)',
    timed: true,
    run: () => {
      const vector = transportVectors.protocols.find((entry) => entry.protocol === 'ml-kem-768');
      if (!vector) throw new Error('no ml-kem-768 vector');
      const handshake = clientHandshake('ml-kem-768', hexToBytes(vector.server.publicKey));
      expectEqual(handshake.clientMaterial.length, 1088, 'ciphertext length');
    },
  },
  {
    name: 'history X-Wing key and DEK unwrap vector',
    timed: true,
    run: () => {
      const seed = hexToBytes(historyVectors.seed);
      expectEqual(bytesToHex(historyRecipientKeyPairFromSeed(seed).publicKey), historyVectors.pk, 'recipient public key');
      const key = unwrapHistoryKey(seed, decodeHistoryWrappedKey(historyVectors.wrap.json), hexToBytes(historyVectors.kid));
      expectEqual(bytesToHex(key.dek), historyVectors.dek, 'DEK');
      for (const entry of historyVectors.content) {
        const opened = openHistoryContent(key, historyVectors.conversationId, entry.stream as HistoryContentStream, BigInt(entry.counter), hexToBytes(entry.ciphertext));
        expectEqual(bytesToHex(opened), entry.plaintext, `content stream ${entry.stream}`);
      }
    },
  },
];

export function runDiagnostics(): DiagnosticResult[] {
  return checks.map((check) => {
    const started = now();
    try {
      check.run();
      return { name: check.name, ok: true, ...(check.timed ? { durationMs: Math.round(now() - started) } : {}) };
    } catch (error) {
      return { name: check.name, ok: false, detail: error instanceof Error ? error.message : String(error) };
    }
  });
}
