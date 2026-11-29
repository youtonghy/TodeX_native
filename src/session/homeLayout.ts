import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

/**
 * Cards of the home page, in their default order: the conversations first
 * (running, waiting for the user, finished today), then the counts, today's
 * usage as on the desktop (the hourly chart and token shares), the week's
 * and month's usage, and plan limits.
 */
export const HOME_WIDGET_IDS = ['running', 'waiting', 'done', 'running-count', 'waiting-count', 'today-count', 'today-tokens', 'hourly', 'shares', 'usage', 'limits'] as const;
export type HomeWidgetId = (typeof HOME_WIDGET_IDS)[number];

/** Columns of the grid on a wide page (the desktop's); a narrow one has two. */
export const HOME_COLUMNS = 4;
/** Page width, in points, from which the grid has all its columns. */
export const HOME_WIDE_WIDTH = 720;
/** Rows a compact conversation card shows. */
export const HOME_COMPACT_ROWS = 3;
/** Widths a card can take, narrowest first. */
const SPANS = [1, 2, 4] as const;

/** Cards listing conversations, which can also be compact. */
export const HOME_LIST_WIDGETS: readonly HomeWidgetId[] = ['running', 'waiting', 'done'];

export type HomeWidgetLayout = {
  id: HomeWidgetId;
  /** Grid columns the card spans on a wide page (at most the columns shown). */
  span: number;
  /** A conversation card showing only its first rows. */
  compact?: boolean;
  /** Removed from the page; it can be added back while customizing. */
  hidden?: boolean;
};

const KEY = 'home.layout.v2';
/** The earlier layout, whose order put the counts first; dropped, not migrated. */
const LEGACY_KEY = 'home.layout.v1';

const DEFAULT_SPANS: Record<HomeWidgetId, number> = {
  running: 4, waiting: 2, done: 2, 'running-count': 1, 'waiting-count': 1, 'today-count': 1, 'today-tokens': 1, hourly: 2, shares: 2, usage: 4, limits: 4,
};
/** Only the counts fit in one column; lists, charts, usage and limits need two. */
const MIN_SPANS: Record<HomeWidgetId, number> = {
  running: 2, waiting: 2, done: 2, 'running-count': 1, 'waiting-count': 1, 'today-count': 1, 'today-tokens': 1, hourly: 2, shares: 2, usage: 2, limits: 2,
};
export const DEFAULT_HOME_LAYOUT: readonly HomeWidgetLayout[] = HOME_WIDGET_IDS.map((id) => ({ id, span: DEFAULT_SPANS[id] }));

const isWidgetId = (value: unknown): value is HomeWidgetId => typeof value === 'string' && (HOME_WIDGET_IDS as readonly string[]).includes(value);

const clampSpan = (id: HomeWidgetId, span: number) => Math.min(HOME_COLUMNS, Math.max(MIN_SPANS[id], Math.round(span)));

/** Columns of a page this wide. */
export function homeColumns(width: number): number {
  return width >= HOME_WIDE_WIDTH ? HOME_COLUMNS : 2;
}

/** The columns a card covers on a grid of `columns`. */
export function effectiveSpan(item: HomeWidgetLayout, columns: number): number {
  return Math.min(clampSpan(item.id, item.span), columns);
}

/**
 * The width a card's size button moves to on a grid of `columns`: the next
 * one that looks different, wrapping round; null when it has only one.
 */
export function nextSpan(item: HomeWidgetLayout, columns: number): number | null {
  const options = SPANS.filter((span) => span >= MIN_SPANS[item.id] && span <= columns);
  if (options.length < 2) return null;
  const current = effectiveSpan(item, columns);
  return options.find((span) => span > current) ?? options[0] ?? null;
}

/** Saved cards in their saved order, then any card the saved layout lacks (the desktop's `normalize`). */
export function normalizeHomeLayout(saved: unknown): HomeWidgetLayout[] {
  const seen = new Set<HomeWidgetId>();
  const layout: HomeWidgetLayout[] = [];
  for (const item of Array.isArray(saved) ? saved : []) {
    if (!item || typeof item !== 'object') continue;
    const record = Object.fromEntries(Object.entries(item));
    if (!isWidgetId(record.id) || seen.has(record.id)) continue;
    seen.add(record.id);
    const span = typeof record.span === 'number' && Number.isFinite(record.span) ? clampSpan(record.id, record.span) : DEFAULT_SPANS[record.id];
    layout.push({
      id: record.id,
      span,
      ...(record.compact === true && HOME_LIST_WIDGETS.includes(record.id) ? { compact: true } : {}),
      ...(record.hidden === true ? { hidden: true } : {}),
    });
  }
  return [...layout, ...DEFAULT_HOME_LAYOUT.filter((item) => !seen.has(item.id))];
}

/**
 * Per-device order, size and visibility of the home cards, never synced
 * (the desktop's `homeLayout`). The phone moves cards with buttons instead
 * of dragging and has no fixed card heights; conversation cards can be
 * compact instead. Saved on every change; a change made before the saved
 * layout loaded wins over it.
 */
export class HomeLayout {
  readonly layout: Store<readonly HomeWidgetLayout[]> = createStore<readonly HomeWidgetLayout[]>(DEFAULT_HOME_LAYOUT);
  private changed = false;

  constructor(private readonly kv: KeyValueStore = keyValueStore) {}

  async hydrate(): Promise<void> {
    void this.kv.remove(LEGACY_KEY).catch(() => undefined);
    // An unreadable entry leaves the default layout.
    const saved = await this.kv.getJson(KEY).catch(() => null);
    if (!this.changed && saved) this.layout.set(normalizeHomeLayout(saved));
  }

  /** Moves a shown card one place among the shown cards. */
  move(id: HomeWidgetId, step: -1 | 1): void {
    const layout = [...this.layout.get()];
    const shown = layout.filter((item) => !item.hidden);
    const at = shown.findIndex((item) => item.id === id);
    const other = at < 0 ? undefined : shown[at + step];
    if (!other) return;
    const from = layout.findIndex((item) => item.id === id);
    const to = layout.findIndex((item) => item.id === other.id);
    const card = layout[from];
    if (!card) return;
    layout[from] = other;
    layout[to] = card;
    this.update(layout);
  }

  setSpan(id: HomeWidgetId, span: number): void {
    this.update(this.layout.get().map((item) => (item.id === id ? { ...item, span: clampSpan(id, span) } : item)));
  }

  setCompact(id: HomeWidgetId, compact: boolean): void {
    this.update(this.layout.get().map((item) => {
      if (item.id !== id) return item;
      const { compact: _compact, ...rest } = item;
      return compact ? { ...rest, compact: true } : rest;
    }));
  }

  hide(id: HomeWidgetId): void {
    this.update(this.layout.get().map((item) => (item.id === id ? { ...item, hidden: true } : item)));
  }

  /** A removed card comes back at the end of the page. */
  show(id: HomeWidgetId): void {
    const layout = this.layout.get();
    const item = layout.find((entry) => entry.id === id);
    if (!item) return;
    const { hidden: _hidden, ...shown } = item;
    this.update([...layout.filter((entry) => entry.id !== id), shown]);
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
