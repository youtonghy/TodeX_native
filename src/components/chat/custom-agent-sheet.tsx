import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { isMentionableModel, type CustomAgentMention } from '@todex/protocol/referenceMenu';
import type { AgentCallingSettings, ProviderDescriptor, ProviderKind } from '@todex/protocol/v2';
import { useT } from '../../i18n';
import { modelCatalog } from '../../session';
import { scopeAllowsAgent } from '../../session/agentCalling';
import { links } from '../../session/links';
import { effortLabel } from '../../session/models';
import { useStore } from '../../session/store';
import { BottomSheet, BottomSheetTitle } from '../bottom-sheet';
import { ProviderIcon } from '../conversations/sidebar-icons';
import { Field } from '../field';
import { Icon } from '../icon';
import { Notice } from '../notice';
import { SelectMenu, type SelectOption } from '../settings/select-menu';
import { Text } from '../text';
import { useThemeColors } from '../use-theme-colors';
import { ModelSheet } from './model-sheet';

type ModelEffortValue = { model: string | null; reasoningEffort: string | null };
const UNSET: ModelEffortValue = { model: null, reasoningEffort: null };

/**
 * `@agent:` › Custom… sheet (ported from desktop's `CustomAgentDialog`):
 * chooses an allowed agent and optionally a model / reasoning effort for
 * one prompt without creating an agent preset.
 */
export function CustomAgentSheet({
  isOpen,
  backendId,
  providers,
  initialAgent,
  onInsert,
  onClose,
}: {
  isOpen: boolean;
  backendId: string;
  providers: readonly ProviderDescriptor[];
  initialAgent?: string;
  onInsert: (agent: CustomAgentMention) => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet isOpen={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      {isOpen ? (
        <CustomAgentSheetBody
          backendId={backendId}
          providers={providers}
          initialAgent={initialAgent}
          onInsert={onInsert}
          onClose={onClose}
        />
      ) : null}
    </BottomSheet>
  );
}

function CustomAgentSheetBody({
  backendId,
  providers,
  initialAgent,
  onInsert,
  onClose,
}: {
  backendId: string;
  providers: readonly ProviderDescriptor[];
  initialAgent?: string;
  onInsert: (agent: CustomAgentMention) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [muted] = useThemeColors(['muted']);
  const liveModels = useStore(modelCatalog.live);
  // `undefined`: loading. `null`: unknown (older backend / failed read), allow all available.
  const [calling, setCalling] = useState<AgentCallingSettings | null | undefined>(undefined);
  const [chosen, setChosen] = useState<ProviderKind | null>(null);
  const [value, setValue] = useState<ModelEffortValue>(UNSET);
  const [pickingModel, setPickingModel] = useState(false);

  useEffect(() => {
    let active = true;
    const api = links.link(backendId)?.api();
    const request = api ? api.getAgentCalling().catch(() => null) : Promise.resolve(null);
    void request.then((settings) => {
      if (active) setCalling(settings);
    });
    return () => { active = false; };
  }, [backendId]);

  const loading = calling === undefined;
  const off = calling?.mcp.enabled === false;
  const agents = useMemo(
    () => (loading ? [] : providers.filter((item) => item.available && (!calling || scopeAllowsAgent(calling.scope, item.id)))),
    [calling, loading, providers],
  );
  const provider = agents.find((item) => item.id === chosen) ?? agents.find((item) => item.id === initialAgent) ?? agents[0];
  const agent = provider?.id ?? null;

  const allowed = agent ? calling?.scope.models[agent] : undefined;
  const models = useMemo(() => {
    if (!agent) return [];
    const live = liveModels[`${backendId}:${agent}`];
    const source = live?.length ? live : provider?.models ?? [];
    return source.filter((item) => isMentionableModel(item.id) && (!allowed || allowed.includes(item.id)));
  }, [agent, allowed, backendId, liveModels, provider?.models]);

  const agentOptions = useMemo<SelectOption<string>[]>(
    () => agents.map((item) => ({ id: item.id, label: item.displayName || item.id })),
    [agents],
  );

  const selectedModel = value.model ? models.find((item) => item.id === value.model) : undefined;
  const modelText = value.model
    ? [
      selectedModel?.displayName || value.model,
      value.reasoningEffort ? effortLabel(value.reasoningEffort) : t('agentPresets.effortUnset'),
    ].join(' · ')
    : t('agentPresets.modelUnset');

  return (
    <>
      <View className="gap-1">
        <BottomSheetTitle>{t('customAgent.title')}</BottomSheetTitle>
        <Text size="sm" className="text-muted">{t('customAgent.description')}</Text>
      </View>

      {off ? <Notice status="warning" title={t('agentPresets.mcpDisabled')} description={t('customAgent.callingOff')} /> : null}

      <Field label={t('agentPresets.agent')}>
        {agentOptions.length > 0 && agent ? (
          <SelectMenu
            label={t('agentPresets.agent')}
            value={agent}
            options={agentOptions}
            isDisabled={off}
            onChange={(next) => {
              if (next === agent) return;
              setChosen(next as ProviderKind);
              setValue(UNSET);
            }}
          />
        ) : (
          <View className="rounded-xl border border-border bg-surface/60 px-3 py-2.5">
            <Text size="sm" className="text-muted">{t(loading ? 'customAgent.loading' : 'customAgent.noAgents')}</Text>
          </View>
        )}
      </Field>

      <Field label={t('agentPresets.modelEffort')}>
        <View className="gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('agentPresets.modelEffort')}
            disabled={!agent || off || models.length === 0}
            onPress={() => setPickingModel(true)}
            className="flex-row items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2.5 active:opacity-80 disabled:opacity-50"
          >
            {agent ? <ProviderIcon provider={agent} color={muted} size={16} /> : null}
            <Text size="sm" className="flex-1 text-foreground" numberOfLines={1}>{modelText}</Text>
            <Icon name="chevron-down" size={16} color={muted} />
          </Pressable>
          {value.model ? (
            <View className="flex-row flex-wrap gap-2">
              {value.reasoningEffort ? (
                <Button
                  size="sm"
                  variant="outline"
                  onPress={() => setValue({ model: value.model, reasoningEffort: null })}
                >
                  {t('agentPresets.clearEffort')}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                onPress={() => setValue(UNSET)}
              >
                {t('agentPresets.clearModel')}
              </Button>
            </View>
          ) : null}
        </View>
      </Field>

      <View className="mt-2 flex-row items-center justify-end gap-2">
        <Button variant="secondary" onPress={onClose}>{t('common.cancel')}</Button>
        <Button
          disabled={!agent || off}
          onPress={() => { if (agent) onInsert({ agent, ...value }); }}
        >
          {t('customAgent.insert')}
        </Button>
      </View>

      {agent && models.length > 0 ? (
        <ModelSheet
          isOpen={pickingModel}
          onOpenChange={setPickingModel}
          models={models}
          provider={agent}
          choice={{
            model: value.model ?? models.find((item) => item.isDefault)?.id ?? models[0].id,
            reasoningEffort: value.reasoningEffort ?? '',
          }}
          onChange={(next) => setValue(next.model ? { model: next.model, reasoningEffort: next.reasoningEffort || null } : UNSET)}
        />
      ) : null}
    </>
  );
}
