import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

const KEY = 'newConversation.target.v1';

export type NewConversationTarget = { backendId: string; workspaceId: string };

/** Where the last new or scheduled conversation went, so the next one starts there (per device). */
export class LastTarget {
  readonly target: Store<NewConversationTarget | null> = createStore<NewConversationTarget | null>(null);
  private loaded: Promise<void> | null = null;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  hydrate(): Promise<void> {
    this.loaded ??= this.kv.getJson(KEY).catch(() => null).then((value) => {
      if (this.target.get() || !value || typeof value !== 'object' || Array.isArray(value)) return;
      const { backendId, workspaceId } = Object.fromEntries(Object.entries(value));
      if (typeof backendId === 'string' && typeof workspaceId === 'string') this.target.set({ backendId, workspaceId });
    });
    return this.loaded;
  }

  remember(target: NewConversationTarget): void {
    this.target.set(target);
    void this.kv.setJson(KEY, target).catch(() => undefined);
  }
}

export const lastTarget = new LastTarget();
