import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { CliSettingsForm } from '../../../../components/settings/cli-settings-form';
import { useT } from '../../../../i18n';
import { CLI_SETTINGS, hasCliSettings } from '../../../../session/cliSettings';

/** The common settings form of a CLI's settings file. */
export default function CliFormScreen() {
  const t = useT();
  const { provider } = useLocalSearchParams<{ provider: string }>();
  if (!hasCliSettings(provider)) return <Redirect href="/settings/cli" />;
  const schema = CLI_SETTINGS[provider];
  return (
    <CliSectionScreen title={t('cliSettings.tabForm')}>
      {(backend) => <CliSettingsForm key={backend.profile?.id} schema={schema} api={backend.api} view="form" />}
    </CliSectionScreen>
  );
}
