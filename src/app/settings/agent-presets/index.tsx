import { AGENT_PRESET_LIMITS, providerDisplayName, type AgentPreset, type ProviderDescriptor } from '@todex/protocol/v2';
import { Stack, router } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, View } from 'react-native';
import { AgentPresetBadge } from '../../../components/settings/agent-preset-badge';
import { Icon, iconSource } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { BackendGate, BackendScopeRow, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { SettingsSection } from '../../../components/settings/section';
import { Spinner } from '../../../components/spinner';
import { Text } from '../../../components/text';
import { useT } from '../../../i18n';
import { agentPresetWarning, agentPresetsFor } from '../../../session/agentPresets';
import { effortLabel } from '../../../session/models';
import { useStore } from '../../../session/store';
import { Button } from '@todex/beui/beui/components/button';

/**
 * Settings → Agent presets for the picked backend (the desktop's
 * `AgentPresetsSettings`): sub-agents any agent session can launch through
 * Agent Calling's `agent_run`. A preset's set agent, model and effort are
 * locked against the caller; empty ones are left to it. A row opens its
 * editor (`edit.tsx`), where it is also deleted.
 */
export default function AgentPresetsScreen() {
  const t = useT();
  const backend = usePanelBackend();
  return (
    <>
      <Stack.Screen options={{ title: t('agentPresets.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <Text size="sm" className="px-1 text-muted">{t('agentPresets.description')}</Text>
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          {backend.profile ? <PresetList key={backend.profile.id} backendId={backend.profile.id} backend={backend} /> : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}

/** "Model · effort" of a preset's lock, or null when the model is left to the caller. */
function modelSummary(preset: AgentPreset, providers: readonly ProviderDescriptor[], effortUnset: string): string | null {
  if (!preset.model) return null;
  const provider = providers.find((item) => item.id === preset.agent);
  const model = provider?.models.find((item) => item.id === preset.model)?.displayName || preset.model;
  return `${model} · ${preset.reasoningEffort ? effortLabel(preset.reasoningEffort) : effortUnset}`;
}

function PresetList({ backendId, backend }: { backendId: string; backend: PanelBackend }) {
  const t = useT();
  const store = agentPresetsFor(backendId, backend.api);
  const { presets, loadError, calling } = useStore(store.state);
  const { open, status } = backend;
  const providers = status.providers;

  useEffect(() => {
    if (open) void store.refresh();
  }, [store, open, status.epoch]);

  if (presets === null) return <Notice status="warning" description={t('agentPresets.unsupported')} />;

  const full = (presets?.length ?? 0) >= AGENT_PRESET_LIMITS.maxPresets;
  const agentName = (id: string) => providers.find((item) => item.id === id)?.displayName || providerDisplayName(id);
  return (
    <>
      {calling && !calling.mcp.enabled ? (
        <Notice status="warning" title={t('agentPresets.mcpDisabled')} description={t('agentPresets.mcpDisabledHint')}>
          <View className="flex-row">
            <Button size="sm" variant="secondary" onPress={() => router.push('/settings/agent-calling')}>{t('agentPresets.openAgentCalling')}</Button>
          </View>
        </Notice>
      ) : null}
      <SettingsSection title={t('agentPresets.listTitle')} hint={full ? t('agentPresets.limitReached', { max: AGENT_PRESET_LIMITS.maxPresets }) : undefined}>
        {loadError !== null ? (
          <Notice status="danger" title={t('agentPresets.readFailed')} description={loadError || undefined}>
            <View className="flex-row">
              <Button size="sm" variant="secondary" onPress={() => { void store.refresh(); }}>{t('settings.retry')}</Button>
            </View>
          </Notice>
        ) : null}
        {presets === undefined ? (
          loadError === null ? <View className="min-h-24 items-center justify-center"><Spinner accessibilityLabel={t('agentPresets.loading')} /></View> : null
        ) : presets.length ? (
          <ListGroup>
            {presets.map((preset) => {
              const warning = agentPresetWarning(preset, providers, calling);
              const model = modelSummary(preset, providers, t('agentPresets.effortUnset'));
              const lock = preset.agent ? [agentName(preset.agent), model].filter(Boolean).join(' · ') : t('agentPresets.caller');
              return (
                <ListGroupItem
                  key={preset.id}
                  prefix={<AgentPresetBadge preset={preset} />}
                  title={preset.name}
                  truncate
                  accessibilityLabel={t('agentPresets.edit', { name: preset.name })}
                  description={(
                    <View className="gap-0.5">
                      {preset.description ? <Text size="sm" numberOfLines={2} className="text-muted">{preset.description}</Text> : null}
                      <Text size="sm" numberOfLines={1} className="text-muted">{lock}</Text>
                      {warning ? <Text size="sm" className="text-warning">{t(warning)}</Text> : null}
                    </View>
                  )}
                  onPress={() => router.push({ pathname: '/settings/agent-presets/edit', params: { id: preset.id } })}
                  suffix={<Icon name="chevron-forward" size={16} className="text-muted" />}
                />
              );
            })}
          </ListGroup>
        ) : (
          <Notice title={t('agentPresets.emptyTitle')} description={t('agentPresets.emptyHint')} />
        )}
        <Button
          variant="outline"
          startIcon={iconSource('add')}
          disabled={presets === undefined || full}
          onPress={() => router.push('/settings/agent-presets/edit')}
        >
          {t('agentPresets.create')}
        </Button>
      </SettingsSection>
    </>
  );
}
