import { CapabilitiesPanel } from '../../../components/settings/capabilities';
import { CliSectionScreen } from '../../../components/settings/cli-section-screen';
import { useT } from '../../../i18n';
import { Text } from '../../../components/text';

/**
 * The Skills and MCPs every agent shares (the desktop's
 * `SharedCapabilitiesPage`): shared sources only, each listed once. Its
 * editors are the CLI pages' with provider `common`.
 */
export default function SharedCapabilitiesScreen() {
  const t = useT();
  return (
    <CliSectionScreen title={t('cliPage.shared')}>
      {(backend) => (
        <>
          <Text size="sm" className="text-muted">{t('cliPage.sharedHint')}</Text>
          <CapabilitiesPanel key={backend.profile?.id} backend={backend} page="common" choice="common" />
        </>
      )}
    </CliSectionScreen>
  );
}
