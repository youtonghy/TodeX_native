import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { DshPluginsView } from '../../../../components/settings/dsh-plugins';
import { OmpPluginsView } from '../../../../components/settings/omp-plugins';
import { PiPluginsView } from '../../../../components/settings/pi-plugins';
import { useT } from '../../../../i18n';
import { DSH_SETTINGS } from '../../../../session/cliSettings';

/** A CLI's plugins: Pi packages, DeepSeek Harness bundles and rows, or omp plugins. */
export default function CliPluginsScreen() {
  const t = useT();
  const { provider } = useLocalSearchParams<{ provider: string }>();
  if (provider !== 'pi' && provider !== 'deepseek-harness' && provider !== 'omp') return <Redirect href="/settings/cli" />;
  return (
    <CliSectionScreen title={t('cliSettings.tabPlugins')}>
      {(backend) => {
        if (provider === 'pi') return <PiPluginsView key={backend.profile?.id} api={backend.api} provider={provider} />;
        if (provider === 'omp') return <OmpPluginsView key={backend.profile?.id} api={backend.api} />;
        return <DshPluginsView key={backend.profile?.id} api={backend.api} provider={provider} scopeHint={t(DSH_SETTINGS.hints.scope)} />;
      }}
    </CliSectionScreen>
  );
}
