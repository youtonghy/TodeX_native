import { secretStore, type SecretStore } from '../platform/storage';

/** SecureStore keys allow `[A-Za-z0-9._-]`: the host goes in as hex. */
export function sshPasswordKey(backendId: string, host: string): string {
  const hex = Array.from(new TextEncoder().encode(host), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `todex.sshPassword.v1.${backendId.replace(/[^A-Za-z0-9._-]/g, '_')}.${hex}`;
}

/**
 * SSH host passwords the user chose to remember, in the device keychain per
 * backend and host (the desktop's `sshPasswordStore`). The backend never keeps
 * them; they are sent with each login, terminal start or test.
 */
export class SshPasswords {
  constructor(private readonly secrets: SecretStore = secretStore) {}

  load(backendId: string, host: string): Promise<string | null> {
    return this.secrets.get(sshPasswordKey(backendId, host)).catch(() => null);
  }

  save(backendId: string, host: string, password: string): Promise<void> {
    return this.secrets.set(sshPasswordKey(backendId, host), password);
  }

  forget(backendId: string, host: string): Promise<void> {
    return this.secrets.remove(sshPasswordKey(backendId, host)).catch(() => undefined);
  }
}

export const sshPasswords = new SshPasswords();
