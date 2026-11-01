import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

const COLLAPSED_KEY = 'layout.sidebarCollapsed.v1';

/** Whether the wide layout's conversation sidebar is collapsed; remembered across launches. */
export class SidebarPreference {
  readonly collapsed: Store<boolean> = createStore(false);
  private changed = false;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    // An unreadable value leaves the sidebar expanded.
    const value = await this.kv.getJson(COLLAPSED_KEY).catch(() => null);
    // A toggle made before the stored value arrived wins.
    if (!this.changed && typeof value === 'boolean') this.collapsed.set(value);
  }

  setCollapsed(collapsed: boolean): void {
    this.changed = true;
    this.collapsed.set(collapsed);
    void this.kv.setJson(COLLAPSED_KEY, collapsed);
  }

  toggle(): void {
    this.setCollapsed(!this.collapsed.get());
  }
}

export const sidebar = new SidebarPreference();
