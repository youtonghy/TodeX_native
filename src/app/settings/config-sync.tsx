import { CONFIG_SYNC_CATEGORIES } from '@todex/protocol/configSync';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo } from 'react';
import { ScrollView, View } from 'react-native';
import { Button } from '../../components/beui/beui/components/button';
import { Card } from '../../components/card';
import { iconSource } from '../../components/icon';
import { Notice } from '../../components/notice';
import { ProgressRing } from '../../components/progress-ring';
import { SafeAreaView } from '../../components/safe-area-view';
import { CategorySection } from '../../components/settings/config-sync/category-section';
import { SidePicker } from '../../components/settings/config-sync/side-picker';
import { Text } from '../../components/text';
import { useT } from '../../i18n';
import { keyValueStore } from '../../platform/storage';
import { backends, isPaired } from '../../session/backends';
import { AGENT_CONFIG_CATEGORIES, ConfigSync, type ConfigSyncDeps, type ConfigSyncPreset } from '../../session/configSync';
import { links } from '../../session/links';
import { panelBackends } from '../../session/panelBackend';
import { useStore } from '../../session/store';
import { useBackends } from '../../session/useBackends';

/** Writes carrying whole skill bundles or provider exports can be slow (the desktop's 60 s). */
const SYNC_TIMEOUT_MS = 60_000;

const deps: ConfigSyncDeps = {
  backendIds: () => panelBackends(backends.profiles).map((profile) => profile.id),
  ineligible: (backendId) => {
    const profile = backends.profile(backendId);
    // Account export and settings writes need a signed device.
    if (!profile || !isPaired(profile)) return 'unpaired';
    return links.statuses.get()[backendId]?.phase === 'open' ? null : 'disconnected';
  },
  backend: (backendId) => {
    const link = links.link(backendId);
    const api = link?.api({ timeout: SYNC_TIMEOUT_MS });
    return link && api ? { api, workspace: link.status.get().version?.scratchWorkspaceRoot ?? '' } : null;
  },
  storage: keyValueStore,
};

/** The page's sync, re-checked whenever backends or their links change. */
function useConfigSync(preset: ConfigSyncPreset | undefined): ConfigSync {
  const sync = useMemo(() => new ConfigSync(deps, preset), [preset]);
  useEffect(() => {
    void sync.start();
    const poke = () => sync.poke();
    const offBackends = backends.state.subscribe(poke);
    const offLinks = links.statuses.subscribe(poke);
    return () => {
      offBackends();
      offLinks();
      sync.dispose();
    };
  }, [sync]);
  return sync;
}

/**
 * Settings → Config sync (the desktop's `ConfigSyncSettings`): a source and a
 * target backend, each read as soon as it is picked. Every CLI account,
 * setting, MCP server, skill and key-auth SSH host is lined up with its
 * counterpart; the ticked ones are written to the target, which never loses
 * anything. On the phone both sides' values stack under each row.
 *
 * Params: `source` and `target` backend ids, and `agent=1` to preselect only
 * the agent config categories (the suggestion on a backend without accounts).
 */
export default function ConfigSyncScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ source?: string; target?: string; agent?: string }>();
  const preset = useMemo<ConfigSyncPreset | undefined>(() => (
    params.source || params.target
      ? { sourceId: params.source ?? '', targetId: params.target ?? '', categories: params.agent ? AGENT_CONFIG_CATEGORIES : [...CONFIG_SYNC_CATEGORIES] }
      : undefined
  ), [params.agent, params.source, params.target]);
  const sync = useConfigSync(preset);
  const state = useStore(sync.state);
  const profiles = panelBackends(useBackends().profiles);
  const nameOf = (id: string) => profiles.find((profile) => profile.id === id)?.name ?? id;
  const names = { source: nameOf(state.source.backendId), target: nameOf(state.target.backendId) };
  const loading = state.source.loading || state.target.loading;
  const locked = state.applying;

  const counts = useMemo(() => {
    let pending = 0; let same = 0; let targetOnly = 0;
    for (const row of state.rows) {
      if (row.status === 'same') same += 1;
      else if (row.status === 'targetOnly') targetOnly += 1;
      else if (row.status !== 'blocked') pending += 1;
    }
    return { pending, same, targetOnly };
  }, [state.rows]);
  const failed = [...state.results.values()].filter((result) => !result.ok).length;

  return (
    <>
      <Stack.Screen options={{ title: t('configSync.title') }} />
      <View className="flex-1 bg-background">
        <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1" contentContainerClassName="gap-4 p-4">
          <Text size="sm" className="px-1 text-muted">{t('configSync.description')}</Text>
          {profiles.length < 2 ? (
            <Notice title={t('configSync.needTwoBackends')} />
          ) : (
            <Card>
              <SidePicker
                label={t('configSync.source')}
                hint={t('configSync.sourceHint')}
                side={state.source}
                blocked={state.sourceBlocked}
                profiles={profiles}
                disabled={locked}
                onChange={(id) => sync.setSourceId(id)}
              />
              <Button
                size="sm"
                variant="ghost"
                className="self-center"
                disabled={locked}
                startIcon={iconSource('swap-vertical-outline')}
                onPress={() => sync.swap()}
              >
                {t('configSync.swap')}
              </Button>
              <SidePicker
                label={t('configSync.target')}
                hint={t('configSync.targetHint')}
                side={state.target}
                blocked={state.targetBlocked}
                profiles={profiles}
                disabled={locked}
                onChange={(id) => sync.setTargetId(id)}
              />
            </Card>
          )}

          {state.ready ? (
            <>
              <View className="flex-row flex-wrap items-center gap-2 px-1">
                <Text size="sm" className="min-w-0 flex-1 text-muted">{t('configSync.summary', counts)}</Text>
                <Button size="sm" variant="ghost" startIcon={iconSource('refresh')} disabled={locked || loading} onPress={() => sync.refresh()}>
                  {t('configSync.refresh')}
                </Button>
              </View>
              {CONFIG_SYNC_CATEGORIES.map((category) => {
                const rows = state.rows.filter((row) => row.category === category);
                if (!rows.length) return null;
                return (
                  <CategorySection
                    key={category}
                    sync={sync}
                    category={category}
                    rows={rows}
                    selected={state.selected}
                    results={state.results}
                    names={names}
                    locked={locked}
                  />
                );
              })}
              {!state.rows.length ? <Notice description={t('configSync.empty')} /> : null}
              {state.rows.length && !counts.pending && !state.results.size ? <Notice description={t('configSync.inSync')} /> : null}
            </>
          ) : null}

          {state.applied && state.results.size ? (
            <Notice status={failed ? 'warning' : 'success'} title={t('configSync.done', { ok: state.results.size - failed, failed })} />
          ) : null}
        </ScrollView>

        {state.ready ? (
          <SafeAreaView edges={['bottom']} className="gap-2 border-t border-border bg-background px-4 pt-3 pb-3">
            {state.applying && state.progress ? (
              <View className="gap-1">
                <View className="flex-row items-center gap-2">
                  <ProgressRing value={state.progress.done / Math.max(state.progress.total, 1)} accessibilityLabel={t('configSync.applying')} />
                  <Text size="sm" className="tabular-nums text-muted">{`${t('configSync.applying')} ${state.progress.done} / ${state.progress.total}`}</Text>
                </View>
                <Text size="xs" className="text-muted">{t('configSync.keepOpen')}</Text>
              </View>
            ) : null}
            <Button
              disabled={locked || loading || state.selected.size === 0}
              loading={locked}
              onPress={() => { void sync.apply(); }}
            >
              {t('configSync.apply', { count: state.selected.size, name: names.target })}
            </Button>
          </SafeAreaView>
        ) : null}
      </View>
    </>
  );
}
