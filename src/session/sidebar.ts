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

const TREE_KEY = 'layout.sidebarTree.v1';

export type SidebarTreeState = {
  /** Folded groups and tag sections, as `backendId:foldId`. */
  folded: string[];
  /** Workspaces folded away from their conversations, as `backendId:workspaceId`. */
  foldedWorkspaces: string[];
  /** Workspaces grouped by tag instead of by group. */
  tagView: boolean;
};

const strings = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : []);

/**
 * The conversation list's folds and view, per device and never synced (the
 * desktop's `useSidebarGroupCollapse`, `useSidebarWorkspaceExpansion` and
 * workspace view). Workspaces start unfolded, so the list still shows
 * conversations until one is folded.
 */
export class SidebarTreePreference {
  readonly state: Store<SidebarTreeState> = createStore<SidebarTreeState>({ folded: [], foldedWorkspaces: [], tagView: false });
  private changed = false;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    const value = await this.kv.getJson(TREE_KEY).catch(() => null);
    if (this.changed || !value || typeof value !== 'object' || Array.isArray(value)) return;
    const saved = Object.fromEntries(Object.entries(value));
    this.state.set({ folded: strings(saved.folded), foldedWorkspaces: strings(saved.foldedWorkspaces), tagView: saved.tagView === true });
  }

  toggleFolded(key: string): void {
    const { folded } = this.state.get();
    this.update({ folded: folded.includes(key) ? folded.filter((item) => item !== key) : [...folded, key] });
  }

  toggleWorkspace(key: string): void {
    const { foldedWorkspaces } = this.state.get();
    this.update({ foldedWorkspaces: foldedWorkspaces.includes(key) ? foldedWorkspaces.filter((item) => item !== key) : [...foldedWorkspaces, key] });
  }

  /** Opens the workspace (and the group or tags it sits in) of the conversation just picked. */
  reveal(workspaceKey: string, folderKeys: string[]): void {
    const { folded, foldedWorkspaces } = this.state.get();
    if (!foldedWorkspaces.includes(workspaceKey) && !folderKeys.some((key) => folded.includes(key))) return;
    this.update({ folded: folded.filter((key) => !folderKeys.includes(key)), foldedWorkspaces: foldedWorkspaces.filter((key) => key !== workspaceKey) });
  }

  toggleTagView(): void {
    this.update({ tagView: !this.state.get().tagView });
  }

  private update(patch: Partial<SidebarTreeState>): void {
    this.changed = true;
    const next = { ...this.state.get(), ...patch };
    this.state.set(next);
    void this.kv.setJson(TREE_KEY, next);
  }
}

export const sidebarTree = new SidebarTreePreference();
