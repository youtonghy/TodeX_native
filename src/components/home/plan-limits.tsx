import { providerDisplayName, type ProviderQuotaSnapshot, type QuotaWindow } from '@todex/protocol/v2';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { links } from '../../session/links';
import { providerQuotaCache, quotaWindowKey, quotaWindowPercent } from '../../session/quota';
import { useStore } from '../../session/store';
import type { BackendProfile } from '../../session/backends';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { useThemeColors } from '../use-theme-colors';
import { Text } from '../text';

/** How often the plan limits are read again while the page shows (the desktop's 60 s). */
const QUOTA_REFRESH_MS = 60_000;

type Plan = { backendId: string; backendName: string; snapshot: ProviderQuotaSnapshot };

const pad = (value: number) => String(value).padStart(2, '0');
const resetTime = (seconds: number) => {
  const date = new Date(seconds * 1000);
  return `${date.getMonth() + 1}-${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** The plans' windows of every paired backend (`GET /v2/providers/quota`), showing under-an-hour cached limits while refreshing. */
export function usePlanLimits(profiles: readonly BackendProfile[]): Plan[] | null {
  const cachedByBackend = useStore(providerQuotaCache.byBackend);
  const [settled, setSettled] = useState(false);

  useFocusEffect(useCallback(() => {
    let alive = true;
    const load = async () => {
      await Promise.all(profiles.map(async (profile) => {
        const api = links.link(profile.id)?.api();
        if (!api) return;
        const response = await api.getProviderQuotas().catch(() => null);
        if (!alive || !response) return;
        const providers = response.providers ?? {};
        providerQuotaCache.set(profile.id, providers);
        quotaCache.set(profile.id, { at: Date.now(), providers });
      }));
      if (alive) setSettled(true);
    };
    void load();
    const timer = setInterval(() => { void load(); }, QUOTA_REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [profiles]));

  return useMemo(() => {
    const all: Plan[] = [];
    let hasCached = false;
    for (const profile of profiles) {
      const providers = cachedByBackend[profile.id] ? providerQuotaCache.get(profile.id) : undefined;
      if (!providers) continue;
      hasCached = true;
      for (const snapshot of Object.values(providers)) {
        if (snapshot.state === 'ok' && snapshot.windows?.length) all.push({ backendId: profile.id, backendName: profile.name, snapshot });
      }
    }
    return settled || hasCached ? all : null;
  }, [profiles, cachedByBackend, settled]);
}

function WindowRow({ window, t, danger, warning }: { window: QuotaWindow; t: ReturnType<typeof useT>; danger: string; warning: string }) {
  const key = quotaWindowKey(window);
  const percent = quotaWindowPercent(window);
  // The desktop's bar turns amber at 75% and red at 90%.
  const color = percent !== null && percent >= 90 ? danger : percent !== null && percent >= 75 ? warning : undefined;
  return (
    <View className="gap-1">
      <View className="flex-row items-center justify-between gap-2">
        <Text size="xs">{key ? t(key) : window.id}</Text>
        <Text size="xs" className="text-muted">{percent === null ? '—' : `${Math.round(percent)}%`}</Text>
      </View>
      <View className="h-1.5 overflow-hidden rounded-full bg-surface">
        <View className={color ? 'h-full' : 'h-full bg-primary'} style={{ width: `${percent ?? 0}%`, ...(color ? { backgroundColor: color } : {}) }} />
      </View>
      {window.resetsAt ? <Text size="xs" className="text-muted">{t('usage.quotaResets', { time: resetTime(window.resetsAt) })}</Text> : null}
    </View>
  );
}

/** The plan limits card (the desktop's `AgentLimitsCard` per agent). */
export function PlanLimits({ plans, showBackend }: { plans: Plan[] | null; showBackend: boolean }) {
  const t = useT();
  const [iconColor, danger, warning] = useThemeColors(['muted', 'destructive', 'warning']);
  if (!plans?.length) return <Text size="sm" className="text-muted">{t('home.limitsEmpty')}</Text>;
  return (
    <View className="gap-4">
      {plans.map(({ backendId, backendName, snapshot }) => (
        <View key={`${backendId}:${snapshot.provider}`} className="gap-2">
          <View className="flex-row items-center gap-2">
            <ProviderIcon provider={snapshot.provider} color={iconColor} size={14} />
            <Text size="sm" className="flex-1 font-medium" numberOfLines={1}>
              {[providerDisplayName(snapshot.provider), snapshot.planType, showBackend ? backendName : ''].filter(Boolean).join(' · ')}
            </Text>
          </View>
          {(snapshot.windows ?? []).map((window) => <WindowRow key={window.id} window={window} t={t} danger={danger} warning={warning} />)}
        </View>
      ))}
    </View>
  );
}

/** Plan snapshots per backend, shared for a minute so reopening the context sheet does not refetch (the desktop's `quotaCache`). */
const quotaCache = new Map<string, { at: number; providers: Record<string, ProviderQuotaSnapshot> }>();

/** One agent's plan on one backend while `active`: undefined while loading, null when the backend has none for it. */
export function useProviderQuota(backendId: string, provider: string, active: boolean): ProviderQuotaSnapshot | null | undefined {
  const cachedByBackend = useStore(providerQuotaCache.byBackend);
  const key = `${backendId}:${provider}`;
  const [fetched, setFetched] = useState<{ key: string; value: ProviderQuotaSnapshot | null } | null>(null);
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const cached = quotaCache.get(backendId);
    const load = cached && Date.now() - cached.at < QUOTA_REFRESH_MS ? Promise.resolve(cached.providers)
      : (links.link(backendId)?.api()?.getProviderQuotas() ?? Promise.reject(new Error('offline'))).then((response) => {
        const providers = response.providers ?? {};
        quotaCache.set(backendId, { at: Date.now(), providers });
        providerQuotaCache.set(backendId, providers);
        return providers;
      });
    load.then(
      (providers) => { if (alive) setFetched({ key, value: providers[provider] ?? null }); },
      () => {
        if (!alive) return;
        const fallback = providerQuotaCache.get(backendId);
        setFetched({ key, value: fallback ? (fallback[provider] ?? null) : null });
      },
    );
    return () => { alive = false; };
  }, [backendId, provider, active, key]);
  if (fetched?.key === key) return fetched.value;
  const warm = cachedByBackend[backendId] ? providerQuotaCache.get(backendId) : undefined;
  return warm ? (warm[provider] ?? null) : undefined;
}

/** One agent's plan limits, or why there are none (the desktop's `quotaMessage`). */
export function ProviderLimits({ quota }: { quota: ProviderQuotaSnapshot | null | undefined }) {
  const t = useT();
  const [danger, warning] = useThemeColors(['destructive', 'warning']);
  const windows = quota?.state === 'ok' ? quota.windows ?? [] : [];
  if (windows.length) return <View className="gap-3">{windows.map((window) => <WindowRow key={window.id} window={window} t={t} danger={danger} warning={warning} />)}</View>;
  const message = quota === undefined ? t('usage.quotaLoading')
    : quota === null || quota.state === 'unsupported' ? t('usage.quotaUnsupported')
      : quota.state === 'ok' ? t('usage.quotaNoWindows')
        : quota.state === 'idle' ? t('usage.quotaIdle')
          : t('usage.quotaError', { reason: quota.reason ?? '—' });
  return <Text size="sm" className="text-muted">{message}</Text>;
}
