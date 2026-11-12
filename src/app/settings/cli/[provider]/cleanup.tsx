import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { NativeHistoryPanel } from '../../../../components/settings/native-history';
import { useT } from '../../../../i18n';
import { nativeHistoryProvider } from '../../../../session/nativeHistory';

/** A CLI's own session history on the picked backend (the desktop's Cleanup tab). */
export default function CliCleanupScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ provider: string; name?: string }>();
  const provider = nativeHistoryProvider(params.provider);
  if (!provider) return <Redirect href="/settings/cli" />;
  return (
    <CliSectionScreen title={t('cliPage.tabCleanup')}>
      {(backend) => <NativeHistoryPanel key={backend.profile?.id} backend={backend} provider={provider} label={params.name || provider} />}
    </CliSectionScreen>
  );
}
