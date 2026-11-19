import { providerDisplayName, type ProviderQuotaSnapshot, type QuotaWindow } from '@todex/protocol/v2';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { links } from '../../session/links';
import type { BackendProfile } from '../../session/backends';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { useThemeColors } from '../use-theme-colors';
import { Text } from '../text';

/** How often the plan limits are read again while the page shows (the desktop's 60 s). */
const QUOTA_REFRESH_MS = 60_000;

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

type Plan = { backendId: string; backendName: string; snapshot: ProviderQuotaSnapshot };

const pad = (value: number) => String(value).padStart(2, '0');
const resetTime = (seconds: number) => {
  const date = new Date(seconds * 1000);
  return `${date.getMonth() + 1}-${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** The plans' windows of every paired backend (`GET /v2/providers/quota`), read while the page is shown. */
export function usePlanLimits(profiles: readonly BackendProfile[]): Plan[] | null {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  useFocusEffect(useCallback(() => {
    let alive = true;
    const load = async () => {
      const all: Plan[] = [];
      for (const profile of profiles) {
        const api = links.link(profile.id)?.api();
        if (!api) continue;
        const response = await api.getProviderQuotas().catch(() => null);
        for (const snapshot of Object.values(response?.providers ?? {})) {
          if (snapshot.state === 'ok' && snapshot.windows?.length) all.push({ backendId: profile.id, backendName: profile.name, snapshot });
        }
      }
      if (alive) setPlans(all);
    };
    void load();
    const timer = setInterval(() => { void load(); }, QUOTA_REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [profiles]));
  return plans;
}

function WindowRow({ window, t, danger, warning }: { window: QuotaWindow; t: ReturnType<typeof useT>; danger: string; warning: string }) {
  const key = WINDOW_KEYS[window.id];
  const percent = typeof window.usedPercent === 'number' ? Math.min(100, Math.max(0, window.usedPercent)) : null;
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
  const [quota, setQuota] = useState<ProviderQuotaSnapshot | null | undefined>(undefined);
  useEffect(() => {
    if (!active) return undefined;
    let alive = true;
    const cached = quotaCache.get(backendId);
    const load = cached && Date.now() - cached.at < QUOTA_REFRESH_MS ? Promise.resolve(cached.providers)
      : (links.link(backendId)?.api()?.getProviderQuotas() ?? Promise.reject(new Error('offline'))).then((response) => {
        const providers = response.providers ?? {};
        quotaCache.set(backendId, { at: Date.now(), providers });
        return providers;
      });
    load.then((providers) => { if (alive) setQuota(providers[provider] ?? null); }, () => { if (alive) setQuota(null); });
    return () => { alive = false; };
  }, [backendId, provider, active]);
  return quota;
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
