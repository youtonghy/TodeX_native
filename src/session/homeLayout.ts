import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

/** Cards of the home page, in their default order (the desktop's, without the hourly chart and token shares). */
export const HOME_WIDGET_IDS = ['running-count', 'waiting-count', 'today-count', 'today-tokens', 'running', 'waiting', 'limits', 'today'] as const;
export type HomeWidgetId = (typeof HOME_WIDGET_IDS)[number];

/** Columns of the grid at full width (the desktop's); a phone shows two, and a card spans at most all of them. */
export const HOME_COLUMNS = 4;

export type HomeWidgetLayout = { id: HomeWidgetId; span: number; hidden?: boolean };

const KEY = 'home.layout.v1';
const DEFAULT_SPANS: Record<HomeWidgetId, number> = {
  'running-count': 1, 'waiting-count': 1, 'today-count': 1, 'today-tokens': 1, running: 2, waiting: 2, limits: 4, today: 4,
};
export const DEFAULT_HOME_LAYOUT: readonly HomeWidgetLayout[] = HOME_WIDGET_IDS.map((id) => ({ id, span: DEFAULT_SPANS[id] }));

const isWidgetId = (value: unknown): value is HomeWidgetId => typeof value === 'string' && (HOME_WIDGET_IDS as readonly string[]).includes(value);

/** Saved cards in their saved order, then any card the saved layout lacks (the desktop's `normalize`). */
export function normalizeHomeLayout(saved: unknown): HomeWidgetLayout[] {
  const seen = new Set<HomeWidgetId>();
  const layout: HomeWidgetLayout[] = [];
  for (const item of Array.isArray(saved) ? saved : []) {
    if (!item || typeof item !== 'object') continue;
    const record = Object.fromEntries(Object.entries(item));
    if (!isWidgetId(record.id) || seen.has(record.id)) continue;
    seen.add(record.id);
    const span = typeof record.span === 'number' ? Math.min(HOME_COLUMNS, Math.max(1, Math.round(record.span))) : DEFAULT_SPANS[record.id];
    layout.push({ id: record.id, span, ...(record.hidden === true ? { hidden: true } : {}) });
  }
  return [...layout, ...DEFAULT_HOME_LAYOUT.filter((item) => !seen.has(item.id))];
}

/**
 * Per-device order, width and visibility of the home cards, never synced
 * (the desktop's `homeLayout`). The phone moves cards with buttons instead
 * of dragging, and has no fixed card heights.
 */
export class HomeLayout {
  readonly layout: Store<readonly HomeWidgetLayout[]> = createStore<readonly HomeWidgetLayout[]>(DEFAULT_HOME_LAYOUT);
  private changed = false;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    const saved = await this.kv.getJson(KEY).catch(() => null);
    if (!this.changed && saved) this.layout.set(normalizeHomeLayout(saved));
  }

  /** Moves a shown card one place among the shown cards. */
  move(id: HomeWidgetId, step: -1 | 1): void {
    const layout = [...this.layout.get()];
    const shown = layout.filter((item) => !item.hidden);
    const at = shown.findIndex((item) => item.id === id);
    const other = shown[at + step];
    if (at < 0 || !other) return;
    const from = layout.findIndex((item) => item.id === id);
    const to = layout.findIndex((item) => item.id === other.id);
    [layout[from], layout[to]] = [layout[to], layout[from]];
    this.update(layout);
  }

  setSpan(id: HomeWidgetId, span: number): void {
    this.update(this.layout.get().map((item) => (item.id === id ? { ...item, span: Math.min(HOME_COLUMNS, Math.max(1, span)) } : item)));
  }

  hide(id: HomeWidgetId): void {
    this.update(this.layout.get().map((item) => (item.id === id ? { ...item, hidden: true } : item)));
  }

  /** A removed card comes back at the end of the page. */
  show(id: HomeWidgetId): void {
    const layout = this.layout.get();
    const item = layout.find((entry) => entry.id === id);
    if (item) this.update([...layout.filter((entry) => entry.id !== id), { id: item.id, span: item.span }]);
  }

  reset(): void {
    this.changed = true;
    this.layout.set(DEFAULT_HOME_LAYOUT);
    void this.kv.remove(KEY).catch(() => undefined);
  }

  private update(next: HomeWidgetLayout[]): void {
    this.changed = true;
    const layout = normalizeHomeLayout(next);
    this.layout.set(layout);
    void this.kv.setJson(KEY, layout).catch(() => undefined);
  }
}

export const homeLayout = new HomeLayout();
