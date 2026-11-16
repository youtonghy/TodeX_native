import { parseMeshInvite } from '@todex/protocol/mesh';
import { parsePairingAddress } from '@todex/protocol/transportCrypto';

/** Where the scanner was opened from, and where each kind of code goes. */
export type ScanOrigin = 'backend' | 'mesh';

export type ScannedCode =
  /** A backend's pairing link (or bare address): add the backend and pair. */
  | { kind: 'pairing'; url: string; target: '/backends/add' }
  /** A group invite (docs/mesh-v1.md "Invites"): join the group. */
  | { kind: 'meshInvite'; invite: string; target: '/settings/mesh' };

/** Reads a scanned QR code; null when it is neither a TodeX pairing link nor a
 * group invite. Neither carries a key: trust comes from the verification code. */
export function readScannedCode(data: string): ScannedCode | null {
  const text = data.trim();
  if (text.startsWith('{') && text.includes('"todex-mesh-invite"')) {
    try {
      parseMeshInvite(text);
      return { kind: 'meshInvite', invite: text, target: '/settings/mesh' };
    } catch {
      return null;
    }
  }
  try {
    return { kind: 'pairing', url: parsePairingAddress(text), target: '/backends/add' };
  } catch {
    return null;
  }
}

/** The scanner's own origin is still under it in the stack (go back to it);
 * any other target replaces the scanner. */
export function returnsToOrigin(code: ScannedCode, origin: ScanOrigin): boolean {
  return origin === (code.kind === 'meshInvite' ? 'mesh' : 'backend');
}
