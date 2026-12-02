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

const TREE_KEY = 'layout.sidebarTree.v2';
/** The first layout stored folded workspaces; its group folds and view carry over. */
const LEGACY_TREE_KEY = 'layout.sidebarTree.v1';

export type SidebarTreeState = {
  /** Folded groups and tag sections, as `backendId:foldId`. */
  folded: string[];
  /** Workspaces opened onto their conversations, as `backendId:workspaceId`; the others are folded. */
  expandedWorkspaces: string[];
  /** Workspaces grouped by tag instead of by group. */
  tagView: boolean;
  /** One section per backend, or every backend's workspaces in one tree, told apart by the backend's dot. */
  layout: ConversationListLayout;
  /** Workspaces pinned above the others, as `backendId:workspaceId` (the desktop's `useSidebarPins` `workspace`). */
  pinnedWorkspaces: string[];
  /** The merged list also shows the workspaces of backends that are not connected (hidden by default, as on the desktop). */
  showOfflineWorkspaces: boolean;
};

export type ConversationListLayout = 'byBackend' | 'merged';

const strings = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((item): item is string => typeof item === 'string'))] : []);

/**
 * The conversation list's folds and view, per device and never synced (the
 * desktop's `useSidebarGroupCollapse`, `useSidebarWorkspaceExpansion` and
 * workspace view, and its workspace pins). As on the desktop, workspaces
 * start folded and the ones the user opens are remembered; groups and tag
 * sections start open.
 */
export class SidebarTreePreference {
  readonly state: Store<SidebarTreeState> = createStore<SidebarTreeState>({ folded: [], expandedWorkspaces: [], tagView: false, layout: 'byBackend', pinnedWorkspaces: [], showOfflineWorkspaces: false });
  private changed = false;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    const read = async (key: string) => {
      const value = await this.kv.getJson(key).catch(() => null);
      return value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
    };
    // The old layout kept folded workspaces, not opened ones: those cannot carry over, so every workspace starts folded.
    const saved = await read(TREE_KEY);
    const legacy = saved ? null : await read(LEGACY_TREE_KEY);
    const value = saved ?? legacy;
    if (this.changed || !value) return;
    this.state.set({
      folded: strings(value.folded),
      expandedWorkspaces: saved ? strings(value.expandedWorkspaces) : [],
      tagView: value.tagView === true,
      layout: value.layout === 'merged' ? 'merged' : 'byBackend',
      pinnedWorkspaces: strings(value.pinnedWorkspaces),
      showOfflineWorkspaces: value.showOfflineWorkspaces === true,
    });
  }

  toggleFolded(key: string): void {
    const { folded } = this.state.get();
    this.update({ folded: folded.includes(key) ? folded.filter((item) => item !== key) : [...folded, key] });
  }

  toggleWorkspace(key: string): void {
    const { expandedWorkspaces } = this.state.get();
    this.update({ expandedWorkspaces: expandedWorkspaces.includes(key) ? expandedWorkspaces.filter((item) => item !== key) : [...expandedWorkspaces, key] });
  }

  /**
   * Opens the workspace (and the group or tags it sits in) of the conversation
   * just picked, as the desktop expands the active workspace's row; folding it
   * again afterwards is kept.
   */
  reveal(workspaceKey: string, folderKeys: string[]): void {
    const { folded, expandedWorkspaces } = this.state.get();
    if (expandedWorkspaces.includes(workspaceKey) && !folderKeys.some((key) => folded.includes(key))) return;
    this.update({
      folded: folded.filter((key) => !folderKeys.includes(key)),
      expandedWorkspaces: expandedWorkspaces.includes(workspaceKey) ? expandedWorkspaces : [...expandedWorkspaces, workspaceKey],
    });
  }

  setLayout(layout: ConversationListLayout): void {
    if (this.state.get().layout !== layout) this.update({ layout });
  }

  togglePinnedWorkspace(key: string): void {
    const { pinnedWorkspaces } = this.state.get();
    this.update({ pinnedWorkspaces: pinnedWorkspaces.includes(key) ? pinnedWorkspaces.filter((item) => item !== key) : [...pinnedWorkspaces, key] });
  }

  setShowOfflineWorkspaces(shown: boolean): void {
    if (this.state.get().showOfflineWorkspaces !== shown) this.update({ showOfflineWorkspaces: shown });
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
