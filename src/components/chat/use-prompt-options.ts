import type { ProviderKind } from '@todex/protocol/v2';
import { modelCatalog } from '../../session';
import { permissionModes, resolveChoice, resolveRunModes } from '../../session/models';
import { useStore } from '../../session/store';
import { useLinkStatus } from '../../session/useLinks';

/**
 * The model, effort, permission and work mode a prompt to `provider` goes
 * with: what the composer shows (remembered per backend and agent). The Git
 * menu's agent actions send with the same.
 */
export function usePromptOptions(backendId: string, provider: ProviderKind) {
  const link = useLinkStatus(backendId);
  useStore(modelCatalog.live);
  const rememberedModel = useStore(modelCatalog.prefs, (prefs) => prefs[`${backendId}:${provider}`]);
  const models = modelCatalog.models(backendId, provider);
  const choice = resolveChoice(models, rememberedModel);
  const rememberedModes = useStore(modelCatalog.runModes, (modes) => modes[`${backendId}:${provider}`]);
  const config = link.providers.find((item) => item.id === provider)?.capabilities.permissionConfig;
  const modes = permissionModes(config);
  const runModes = resolveRunModes(config, rememberedModes);
  const sendOptions = {
    ...choice,
    ...(runModes.permissionMode ? { permissionMode: runModes.permissionMode } : {}),
    workMode: runModes.workMode,
  };
  /** A permission mode must be picked before sending when the agent has modes. */
  const missingPermission = modes.length > 0 && !runModes.permissionMode;
  return { link, models, choice, config, modes, runModes, sendOptions, missingPermission };
}
