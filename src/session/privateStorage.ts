import type { LinkHandle } from './link';

/**
 * Where a backend keeps private conversations' temp folders (`/v2/version`
 * `privateConversationStorage`, TodeX_backend docs/API.md): `memory` (a RAM
 * disk) or `disk` (no RAM-backed folder; attachments are written briefly and
 * deleted with the conversation). Missing on backends without private
 * conversations. The desktop adds `private.noticeDisk` to the private
 * conversation notice for `disk` (`ChatPanel`).
 */
export type PrivateConversationStorage = 'memory' | 'disk';

export function parsePrivateConversationStorage(json: unknown): PrivateConversationStorage | undefined {
  if (!json || typeof json !== 'object' || !('privateConversationStorage' in json)) return undefined;
  const value = json.privateConversationStorage;
  return value === 'memory' || value === 'disk' ? value : undefined;
}

/**
 * Reads `privateConversationStorage` from `/v2/version` over the sealed
 * link. The protocol's connection probe does not keep the field, so it is
 * read here, once per backend and link epoch (a reconnect may have reached
 * a restarted or upgraded backend), and only when a private conversation
 * shows. Undefined when the read fails or the backend does not say.
 */
export class PrivateStorageReader {
  private readonly reads = new Map<string, { epoch: number; value: Promise<PrivateConversationStorage | undefined> }>();

  constructor(private readonly linkOf: (backendId: string) => Pick<LinkHandle, 'fetch'> | undefined) {}

  read(backendId: string, epoch: number): Promise<PrivateConversationStorage | undefined> {
    const known = this.reads.get(backendId);
    if (known && known.epoch === epoch) return known.value;
    const link = this.linkOf(backendId);
    if (!link) return Promise.resolve(undefined);
    const value = link.fetch({ method: 'GET', path: '/v2/version', headers: { accept: 'application/json' } }).then(
      (response) => {
        if (response.status < 200 || response.status >= 300) return undefined;
        const json: unknown = JSON.parse(new TextDecoder().decode(response.body));
        return parsePrivateConversationStorage(json);
      },
    ).catch(() => {
      // Read again on the next request: this attempt says nothing about the backend.
      if (this.reads.get(backendId)?.value === value) this.reads.delete(backendId);
      return undefined;
    });
    this.reads.set(backendId, { epoch, value });
    return value;
  }
}
