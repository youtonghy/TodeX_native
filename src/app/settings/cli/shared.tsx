import { CapabilitiesPanel } from '../../../components/settings/capabilities';
import { CliSectionScreen } from '../../../components/settings/cli-section-screen';
import { Text } from '../../../components/ui/text';
import { useT } from '../../../i18n';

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
          <Text variant="body-2" className="text-text-secondary">{t('cliPage.sharedHint')}</Text>
          <CapabilitiesPanel key={backend.profile?.id} backend={backend} page="common" choice="common" />
        </>
      )}
    </CliSectionScreen>
  );
}
