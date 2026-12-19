import type { ProviderQuotaSnapshot, QuotaWindow } from '@todex/protocol/v2';
import type { MessageKey } from '../i18n';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, type Store } from './store';

// Plan quota helpers and cache (the desktop's `session/quota.ts` and
// `session/providerQuotaCache.ts`).

/** Backends before the rejected-window fix reported a rate-limited Claude Code turn as one `session` window without a percentage. */
export const LEGACY_REJECTED_WINDOW = 'session';

/** How long a cached quota answer stays valid on the home page while refreshing (1 hour, matching the desktop). */
export const PROVIDER_QUOTA_CACHE_MS = 60 * 60_000;

const CACHE_KEY = 'providerQuotas.v1';

const WINDOW_KEYS: Record<string, MessageKey> = {
  primary: 'usage.quotaWindow.primary',
  secondary: 'usage.quotaWindow.secondary',
  five_hour: 'usage.quotaWindow.five_hour',
  seven_day: 'usage.quotaWindow.seven_day',
  'gemini-weekly': 'usage.quotaWindow.gemini_weekly',
  'gemini-5h': 'usage.quotaWindow.gemini_5h',
  '3p-weekly': 'usage.quotaWindow.third_party_weekly',
  '3p-5h': 'usage.quotaWindow.third_party_5h',
};

/** i18n key for a quota window id, mapping legacy `'session'` windows to `'five_hour'`. */
export function quotaWindowKey(window: QuotaWindow): MessageKey | null {
  const id = window.id === LEGACY_REJECTED_WINDOW ? 'five_hour' : window.id;
  return WINDOW_KEYS[id] ?? null;
}

/** Clamped 0–100 usage percentage for a quota window; legacy `'session'` without a number means 100%. */
export function quotaWindowPercent(window: QuotaWindow): number | null {
  const reported = typeof window.usedPercent === 'number'
    ? window.usedPercent
    : window.id === LEGACY_REJECTED_WINDOW
      ? 100
      : null;
  return reported === null ? null : Math.min(100, Math.max(0, reported));
}

export type QuotasByProvider = Record<string, ProviderQuotaSnapshot>;
export type CachedProviderQuotas = { savedAt: number; providers: QuotasByProvider };

/**
 * Last plan limits each backend reported, persisted for an hour so Home shows
 * them immediately on launch while asking backends again.
 */
export class ProviderQuotaCache {
  readonly byBackend: Store<Record<string, CachedProviderQuotas>> = createStore<Record<string, CachedProviderQuotas>>({});
  private loaded: Promise<void> | null = null;

  constructor(
    private readonly kv: KeyValueStore = keyValueStore,
    private readonly now: () => number = Date.now,
  ) {}

  hydrate(): Promise<void> {
    this.loaded ??= this.kv.getJson(CACHE_KEY).catch(() => null).then((value) => {
      if (!isRecord(value)) return;
      const currentTime = this.now();
      const fresh: Record<string, CachedProviderQuotas> = {};
      for (const [backendId, raw] of Object.entries(value)) {
        const entry = parseCacheEntry(raw);
        if (!entry) continue;
        const age = currentTime - entry.savedAt;
        if (age >= 0 && age < PROVIDER_QUOTA_CACHE_MS) fresh[backendId] = entry;
      }
      this.byBackend.set((current) => ({ ...fresh, ...current }));
    });
    return this.loaded;
  }

  get(backendId: string, now = this.now()): QuotasByProvider | undefined {
    const entry = this.byBackend.get()[backendId];
    if (!entry) return undefined;
    const age = now - entry.savedAt;
    return age >= 0 && age < PROVIDER_QUOTA_CACHE_MS ? entry.providers : undefined;
  }

  set(backendId: string, providers: QuotasByProvider, now = this.now()): void {
    const next: Record<string, CachedProviderQuotas> = {};
    for (const [id, entry] of Object.entries(this.byBackend.get())) {
      if (id === backendId) continue;
      const age = now - entry.savedAt;
      if (age >= 0 && age < PROVIDER_QUOTA_CACHE_MS) next[id] = entry;
    }
    next[backendId] = { savedAt: now, providers };
    this.byBackend.set(next);
    void this.kv.setJson(CACHE_KEY, next).catch((error) => {
      console.warn('[todex] could not cache plan limits', error);
    });
  }
}

export const providerQuotaCache = new ProviderQuotaCache();

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isProviderSnapshot(value: unknown): value is ProviderQuotaSnapshot {
  return isRecord(value)
    && typeof value.provider === 'string'
    && value.scope === 'account'
    && (value.state === 'ok' || value.state === 'idle' || value.state === 'unavailable' || value.state === 'unsupported');
}

function parseCacheEntry(value: unknown): CachedProviderQuotas | null {
  if (!isRecord(value) || typeof value.savedAt !== 'number' || !Number.isFinite(value.savedAt)) return null;
  if (!isRecord(value.providers)) return null;
  const providers: QuotasByProvider = {};
  for (const [key, item] of Object.entries(value.providers)) {
    if (isProviderSnapshot(item)) providers[key] = item;
  }
  return { savedAt: value.savedAt, providers };
}
