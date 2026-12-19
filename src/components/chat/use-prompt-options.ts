import type { ProviderKind } from '@todex/protocol/v2';
import { useEffect } from 'react';
import { modelCatalog, referenceSources } from '../../session';
import { conversationKey } from '../../session/conversations';
import { permissionModes, resolveChoice, resolveRunModes, type ModelChoice } from '../../session/models';
import { capabilityScope } from '../../session/referenceSources';
import {
  SMART_EXECUTE_PERMISSION,
  smartPromptFields,
  smartPromptPhase,
  smartWorkMode,
  smartWorkModeAvailable,
  type SmartPhase,
} from '../../session/smartWorkMode';
import { useStore } from '../../session/store';
import { useLinkStatus } from '../../session/useLinks';

/**
 * The model, effort, permission and work mode a prompt to `provider` goes
 * with: what the composer shows (remembered per backend and agent, or driven
 * by Smart work mode when active for `targetId`). The Git menu's agent actions
 * send with the same.
 */
export function usePromptOptions(
  backendId: string,
  provider: ProviderKind,
  targetId?: string,
  workspacePath = '',
  attachedSkills: readonly { name: string }[] = [],
) {
  const link = useLinkStatus(backendId);
  useStore(modelCatalog.live);
  const rememberedModel = useStore(modelCatalog.prefs, (prefs) => prefs[`${backendId}:${provider}`]);
  const models = modelCatalog.models(backendId, provider);
  const rememberedChoice = resolveChoice(models, rememberedModel);
  const rememberedModes = useStore(modelCatalog.runModes, (modes) => modes[`${backendId}:${provider}`]);
  const config = link.providers.find((item) => item.id === provider)?.capabilities.permissionConfig;
  const modes = permissionModes(config);
  const runModes = resolveRunModes(config, rememberedModes);

  const smartConfig = useStore(smartWorkMode.config);
  const smartState = useStore(
    smartWorkMode.conversations,
    (all) => (targetId ? all[conversationKey(backendId, targetId)] : undefined),
  );
  const smartAvailable = smartWorkModeAvailable(provider, config);
  const rawSmartPhase: SmartPhase | null = smartAvailable && targetId ? (smartState?.phase ?? null) : null;
  const smartPhase: SmartPhase | null = rawSmartPhase
    ? smartPromptPhase(smartConfig, rawSmartPhase, attachedSkills)
    : null;

  const skillWorkspace = workspacePath || link.version?.scratchWorkspaceRoot || '';
  const needsSkills = smartPhase === 'plan' && Boolean(smartConfig.plan.skill) && Boolean(skillWorkspace);
  useEffect(() => {
    if (needsSkills) referenceSources.ensureCapabilities(backendId, skillWorkspace, [provider]);
  }, [needsSkills, backendId, skillWorkspace, provider]);

  const catalog = useStore(
    referenceSources.capabilities,
    (all) => (skillWorkspace ? all[capabilityScope(backendId, skillWorkspace)]?.[provider] : undefined),
  );
  const smartFields = smartPhase
    ? smartPromptFields(
      smartConfig,
      smartPhase,
      models,
      catalog?.status === 'ready' ? catalog.skills?.skills : undefined,
      config?.supportsReplan === true,
    )
    : null;

  const choice: ModelChoice = smartFields
    ? { model: smartFields.model, reasoningEffort: smartFields.reasoningEffort ?? '' }
    : rememberedChoice;
  const effectivePermission = smartPhase === 'execute' ? SMART_EXECUTE_PERMISSION : runModes.permissionMode;
  /** The remembered model and modes, Smart work mode aside (`/plan <prompt>` sends with them once it leaves Smart). */
  const plainSendOptions = {
    ...rememberedChoice,
    ...(runModes.permissionMode ? { permissionMode: runModes.permissionMode } : {}),
    workMode: runModes.workMode,
  };
  const sendOptions = smartFields
    ? {
      ...(smartFields.model ? { model: smartFields.model } : {}),
      ...(smartFields.reasoningEffort ? { reasoningEffort: smartFields.reasoningEffort } : {}),
      ...(effectivePermission ? { permissionMode: effectivePermission } : {}),
      workMode: smartFields.workMode,
      ...(smartFields.afterPlan ? { afterPlan: smartFields.afterPlan } : {}),
      ...(smartFields.replan ? { replan: smartFields.replan } : {}),
    }
    : plainSendOptions;
  /** A permission mode must be picked before sending when the agent has modes (Smart execute forces `auto`). */
  const missingPermission = smartPhase === 'execute' ? false : modes.length > 0 && !runModes.permissionMode;

  return {
    link,
    models,
    choice,
    config,
    modes,
    runModes,
    sendOptions,
    plainSendOptions,
    missingPermission,
    smartAvailable,
    smartPhase,
    smartSkill: smartFields?.skill,
    smartMissingSkill: smartFields?.missingSkill,
  };
}
