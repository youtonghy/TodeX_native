import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliSectionScreen } from '../../../../../components/settings/cli-section-screen';
import { DshPluginConfigView, PiPluginConfigView } from '../../../../../components/settings/plugin-config';
import { isDshPluginConfigId } from '../../../../../session/dshPlugins';
import { isPiPluginConfigId } from '../../../../../session/piPlugins';

/** A known plugin's settings page (Pi extension or DeepSeek Harness plugin), titled with its package name. */
export default function CliPluginConfigScreen() {
  const { provider, config, title } = useLocalSearchParams<{ provider: string; config: string; title?: string }>();
  const name = title || config;
  if (provider === 'pi' && isPiPluginConfigId(config)) {
    return (
      <CliSectionScreen title={name}>
        {(backend) => <PiPluginConfigView key={backend.profile?.id} api={backend.api} config={config} title={name} provider={provider} />}
      </CliSectionScreen>
    );
  }
  if (provider === 'deepseek-harness' && isDshPluginConfigId(config)) {
    return (
      <CliSectionScreen title={name}>
        {(backend) => <DshPluginConfigView key={backend.profile?.id} api={backend.api} id={config} />}
      </CliSectionScreen>
    );
  }
  return <Redirect href="/settings/cli" />;
}
