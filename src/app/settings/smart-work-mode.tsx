import type { ProviderModelDescriptor } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { ModelSheet, effortColors } from '../../components/chat/model-sheet';
import { Icon } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Notice } from '../../components/notice';
import { BackendGate, BackendScopeRow, usePanelBackend, type PanelBackend } from '../../components/settings/backend-scope';
import { useBackendCapabilities } from '../../components/settings/capabilities';
import { SettingsSection } from '../../components/settings/section';
import { SelectMenu } from '../../components/settings/select-menu';
import { Button, ButtonText } from '../../components/ui/button';
import { Text } from '../../components/ui/text';
import { useT } from '../../i18n';
import { modelCatalog } from '../../session';
import type { BackendCapabilities } from '../../session/capabilities';
import { displayedEffort, effortLabel, type ModelChoice } from '../../session/models';
import {
  SMART_WORK_MODE_PROVIDER,
  resolveSmartStage,
  smartWorkMode,
  type SmartStage,
  type SmartWorkModeConfig,
} from '../../session/smartWorkMode';
import { useStore } from '../../session/store';

const NO_SKILL = '__none__';

/**
 * Settings -> Smart work mode (ported from `TodeX_desktop`'s
 * `SmartWorkModeSettings`): device-wide plan and execute stages for Claude
 * Code, populated from the focused backend's models and skill catalog.
 */
export default function SmartWorkModeSettingsScreen() {
  const t = useT();
  const backend = usePanelBackend();

  return (
    <>
      <Stack.Screen options={{ title: t('smart.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <Text size="sm" className="px-1 text-muted-foreground">{t('smart.description')}</Text>
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          <SmartWorkModeContent backend={backend} />
        </BackendGate>
      </ScrollView>
    </>
  );
}

function SmartWorkModeContent({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const caps = useBackendCapabilities(backend);
  const config = useStore(smartWorkMode.config);
  const hydrated = useStore(smartWorkMode.hydrated);
  useStore(modelCatalog.live);

  const backendId = backend.profile?.id ?? '';
  const provider = backend.status.providers.find((item) => item.id === SMART_WORK_MODE_PROVIDER && item.available);
  const catalogModels = backendId ? modelCatalog.models(backendId, SMART_WORK_MODE_PROVIDER) : [];
  const models = catalogModels.length ? catalogModels : (provider?.models ?? []);

  if (!provider) {
    return <Notice status="default" description={t('smart.unavailable')} />;
  }

  const disabled = !hydrated;
  const update = (next: SmartWorkModeConfig) => smartWorkMode.setConfig(next);

  return (
    <View className="gap-6">
      <SettingsSection title={t('smart.planStage')}>
        <ListGroup>
          <ListGroupItem
            title={t('smart.model')}
            description={t('smart.planModelHint')}
            suffix={(
              <StageModelPicker
                label={`${t('smart.planStage')} · ${t('smart.model')}`}
                stage={config.plan}
                models={models}
                isDisabled={disabled}
                onChange={(stage) => update({ ...config, plan: { ...config.plan, ...stage } })}
              />
            )}
          />
          {caps ? (
            <PlanSkillRow
              caps={caps}
              backend={backend}
              configuredSkill={config.plan.skill}
              isDisabled={disabled}
              onChange={(skill) => update({ ...config, plan: { ...config.plan, skill } })}
            />
          ) : null}
        </ListGroup>
      </SettingsSection>

      <SettingsSection title={t('smart.executeStage')}>
        <ListGroup>
          <ListGroupItem
            title={t('smart.model')}
            description={t('smart.executeModelHint')}
            suffix={(
              <StageModelPicker
                label={`${t('smart.executeStage')} · ${t('smart.model')}`}
                stage={config.execute}
                models={models}
                isDisabled={disabled}
                onChange={(stage) => update({ ...config, execute: stage })}
              />
            )}
          />
          <ListGroupItem
            title={t('smart.permission')}
            description={t('smart.permissionHint')}
            suffix={<Text size="sm" className="text-muted-foreground">{t('smart.permissionAuto')}</Text>}
          />
        </ListGroup>
      </SettingsSection>
    </View>
  );
}

function PlanSkillRow({ caps, backend, configuredSkill, isDisabled, onChange }: {
  caps: BackendCapabilities;
  backend: PanelBackend;
  configuredSkill: string;
  isDisabled: boolean;
  onChange: (skill: string) => void;
}) {
  const t = useT();
  const capState = useStore(caps.state);
  const { open, status } = backend;

  useEffect(() => {
    if (open) caps.ensure([SMART_WORK_MODE_PROVIDER]);
  }, [caps, open, status.epoch]);

  const catalog = capState.catalogs[SMART_WORK_MODE_PROVIDER];
  const skills = [...new Set((catalog?.skills?.skills ?? []).filter((item) => item.valid).map((item) => item.name))]
    .sort((a, b) => a.localeCompare(b));
  const skillListed = !configuredSkill || skills.includes(configuredSkill);
  const options = [
    { id: NO_SKILL, label: t('smart.skillNone') },
    ...(!skillListed ? [{ id: configuredSkill, label: t('smart.skillNotFound', { skill: configuredSkill }) }] : []),
    ...skills.map((name) => ({ id: name, label: name })),
  ];

  return (
    <ListGroupItem
      title={t('smart.skill')}
      description={t('smart.skillHint')}
      suffix={(
        <SelectMenu
          label={t('smart.skill')}
          value={configuredSkill || NO_SKILL}
          options={options}
          isDisabled={isDisabled}
          className="max-w-44"
          onChange={(next) => onChange(next === NO_SKILL ? '' : next)}
        />
      )}
    />
  );
}

function StageModelPicker({ label, stage, models, isDisabled, onChange }: {
  label: string;
  stage: SmartStage;
  models: ProviderModelDescriptor[];
  isDisabled: boolean;
  onChange: (stage: SmartStage) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const resolved = resolveSmartStage(stage, models);
  const descriptor = models.find((item) => item.id === resolved.model);
  const choice: ModelChoice = { model: resolved.model, reasoningEffort: resolved.reasoningEffort ?? '' };
  const effort = displayedEffort(descriptor, choice);
  const modelLabel = descriptor?.displayName || resolved.model || t('chat.modelDefault');
  const display = effort ? `${modelLabel} · ${effortLabel(effort)}` : modelLabel;

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="max-w-48 gap-1.5"
        accessibilityLabel={label}
        isDisabled={isDisabled || !models.length}
        onPress={() => setOpen(true)}
      >
        <Icon name="hardware-chip-outline" size={16} className={effort ? effortColors(effort).text : 'text-muted-foreground'} />
        <ButtonText numberOfLines={1} className="shrink">{display}</ButtonText>
      </Button>
      <ModelSheet
        isOpen={open}
        onOpenChange={setOpen}
        models={models}
        choice={choice}
        onChange={(next) => onChange({ model: next.model, reasoningEffort: next.reasoningEffort || null })}
      />
    </>
  );
}
