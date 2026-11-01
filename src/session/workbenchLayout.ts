import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

const LAYOUT_KEY = 'layout.workbench.v1';

/** The workbench is never narrower than this; dragging below it collapses it (the desktop's aside `minSize`). */
export const WORKBENCH_MIN_WIDTH = 280;
export const WORKBENCH_DEFAULT_WIDTH = 360;
/** The chat beside the workbench keeps at least this much (the desktop's `app-layout-main` `minSize`). */
export const CHAT_MIN_WIDTH = 360;

export type WorkbenchLayoutState = { collapsed: boolean; width: number };

/**
 * The workbench width for a row of `available` points shared with the chat,
 * or 0 when both do not fit (the workbench then stays collapsed).
 */
export function fitWorkbenchWidth(width: number, available: number): number {
  const max = available - CHAT_MIN_WIDTH;
  if (max < WORKBENCH_MIN_WIDTH) return 0;
  return Math.round(Math.min(max, Math.max(WORKBENCH_MIN_WIDTH, width)));
}

function parseLayout(value: unknown): Partial<WorkbenchLayoutState> {
  if (!value || typeof value !== 'object') return {};
  const record = value as Record<string, unknown>;
  return {
    ...(typeof record.collapsed === 'boolean' ? { collapsed: record.collapsed } : {}),
    ...(typeof record.width === 'number' && Number.isFinite(record.width) ? { width: Math.max(WORKBENCH_MIN_WIDTH, record.width) } : {}),
  };
}

/**
 * The right-hand workbench's width and whether it is collapsed, shared by
 * every conversation and remembered across launches (the desktop keeps the
 * aside size in its layout store).
 */
export class WorkbenchLayout {
  readonly state: Store<WorkbenchLayoutState> = createStore<WorkbenchLayoutState>({ collapsed: false, width: WORKBENCH_DEFAULT_WIDTH });
  private changed = false;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    // An unreadable value keeps the defaults.
    const value = await this.kv.getJson(LAYOUT_KEY).catch(() => null);
    // A change made before the stored value arrived wins.
    if (!this.changed) this.state.set((current) => ({ ...current, ...parseLayout(value) }));
  }

  setCollapsed(collapsed: boolean): void {
    this.update({ collapsed });
  }

  toggle(): void {
    this.setCollapsed(!this.state.get().collapsed);
  }

  /** Remembers a dragged width (already fitted to the window). */
  setWidth(width: number): void {
    this.update({ width: Math.max(WORKBENCH_MIN_WIDTH, Math.round(width)) });
  }

  private update(patch: Partial<WorkbenchLayoutState>): void {
    this.changed = true;
    this.state.set((current) => ({ ...current, ...patch }));
    void this.kv.setJson(LAYOUT_KEY, this.state.get()).catch(() => {
      // Not remembering the layout is harmless; the next change retries.
    });
  }
}

export const workbenchLayout = new WorkbenchLayout();
