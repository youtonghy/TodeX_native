import { deviceIdentityFromSecret, type DeviceIdentity } from '@todex/protocol/deviceAuth';

const DEVICE_IDENTITY_CACHE_LIMIT = 16;
const deviceIdentityCache = new Map<string, DeviceIdentity | null>();

/**
 * `deviceIdentityFromSecret` derives the Ed25519 public key on every call, in
 * plain JavaScript; links (each connect) and device groups (each path race,
 * measure and ticket) reuse the identity of each of the few device secrets.
 * Ported from the desktop's `cachedDeviceIdentity` (`session/helpers.ts`).
 */
export function cachedDeviceIdentity(secret: string | null | undefined): DeviceIdentity | null {
  if (!secret) return null;
  if (deviceIdentityCache.has(secret)) return deviceIdentityCache.get(secret) ?? null;
  const identity = deviceIdentityFromSecret(secret);
  if (deviceIdentityCache.size >= DEVICE_IDENTITY_CACHE_LIMIT) deviceIdentityCache.clear();
  deviceIdentityCache.set(secret, identity);
  return identity;
}
