import type { ProviderQuotaSnapshot } from '@todex/protocol/v2';
import type { KeyValueStore } from '../platform/storage';
import {
  LEGACY_REJECTED_WINDOW, PROVIDER_QUOTA_CACHE_MS, ProviderQuotaCache, quotaWindowKey, quotaWindowPercent,
} from './quota';

function memoryKv(initial?: Record<string, unknown>): { kv: KeyValueStore; data: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(initial ?? {}));
  return {
    data,
    kv: {
      getJson: async (key) => data.get(key) ?? null,
      setJson: async (key, value) => { data.set(key, value); },
      remove: async (key) => { data.delete(key); },
    },
  };
}

const snapshot = (provider: string, usedPercent = 42): ProviderQuotaSnapshot => ({
  provider,
  scope: 'account',
  state: 'ok',
  windows: [{ id: 'five_hour', usedPercent }],
});

test('maps legacy rejected session windows to five_hour at 100% when usedPercent is missing', () => {
  expect(quotaWindowKey({ id: LEGACY_REJECTED_WINDOW })).toBe('usage.quotaWindow.five_hour');
  expect(quotaWindowPercent({ id: LEGACY_REJECTED_WINDOW })).toBe(100);
  expect(quotaWindowPercent({ id: LEGACY_REJECTED_WINDOW, usedPercent: 72 })).toBe(72);
  expect(quotaWindowPercent({ id: 'five_hour', usedPercent: 140 })).toBe(100);
  expect(quotaWindowPercent({ id: 'five_hour', usedPercent: -5 })).toBe(0);
  expect(quotaWindowPercent({ id: 'five_hour' })).toBeNull();
  expect(quotaWindowKey({ id: 'custom-window' })).toBeNull();
});

test('caches quotas per backend for up to an hour, persists them, and prunes expired entries', async () => {
  let clock = 1_000_000;
  const { kv, data } = memoryKv();
  const cache = new ProviderQuotaCache(kv, () => clock);

  cache.set('b1', { claude: snapshot('claude', 55) });
  expect(cache.get('b1')).toEqual({ claude: snapshot('claude', 55) });

  clock += PROVIDER_QUOTA_CACHE_MS - 1;
  expect(cache.get('b1')).toEqual({ claude: snapshot('claude', 55) });

  // Adding b2 after b1 expired prunes b1 from both store and persisted JSON.
  clock += 1;
  expect(cache.get('b1')).toBeUndefined();
  cache.set('b2', { codex: snapshot('codex', 25) });
  await Promise.resolve();
  expect(cache.byBackend.get().b1).toBeUndefined();
  expect(Object.keys(cache.byBackend.get())).toEqual(['b2']);
  const stored = data.get('providerQuotas.v1');
  expect(stored && typeof stored === 'object' ? Object.keys(stored) : []).toEqual(['b2']);
});

test('hydrates fresh cached entries and drops stale or invalid ones', async () => {
  const now = 10_000_000;
  const { kv } = memoryKv({
    'providerQuotas.v1': {
      fresh: { savedAt: now - 10_000, providers: { claude: snapshot('claude', 30) } },
      stale: { savedAt: now - PROVIDER_QUOTA_CACHE_MS, providers: { claude: snapshot('claude', 80) } },
      corrupt: { savedAt: 'bad', providers: {} },
    },
  });
  const cache = new ProviderQuotaCache(kv, () => now);
  await cache.hydrate();

  expect(cache.get('fresh')).toEqual({ claude: snapshot('claude', 30) });
  expect(cache.get('stale')).toBeUndefined();
  expect(cache.get('corrupt')).toBeUndefined();
});
