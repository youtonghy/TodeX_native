import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { CliRawEditor } from '../../../../components/settings/cli-settings-form';
import { useT } from '../../../../i18n';
import { CLI_SETTINGS, hasCliSettings } from '../../../../session/cliSettings';

/** A CLI's settings file as text. */
export default function CliRawScreen() {
  const t = useT();
  const { provider } = useLocalSearchParams<{ provider: string }>();
  if (!hasCliSettings(provider)) return <Redirect href="/settings/cli" />;
  const schema = CLI_SETTINGS[provider];
  return (
    <CliSectionScreen title={t('cliSettings.tabRaw')}>
      {(backend) => <CliRawEditor key={backend.profile?.id} schema={schema} api={backend.api} />}
    </CliSectionScreen>
  );
}
