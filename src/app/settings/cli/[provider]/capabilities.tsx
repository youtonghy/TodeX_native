import { Redirect, useLocalSearchParams } from 'expo-router';
import { CapabilitiesPanel, capabilityChoice } from '../../../../components/settings/capabilities';
import { usePanelBackend } from '../../../../components/settings/backend-scope';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { useT } from '../../../../i18n';

/** A CLI's Skills and MCPs on the picked backend (the desktop's MCP / Skill tab). */
export default function CliCapabilitiesScreen() {
  const t = useT();
  const { provider } = useLocalSearchParams<{ provider: string }>();
  const backend = usePanelBackend();
  const choice = capabilityChoice(backend, provider);
  // The section exists while the backend offers the agent; one that stopped offering it goes back.
  if (backend.open && backend.status.providers.length && !choice) return <Redirect href="/settings/cli" />;
  return (
    <CliSectionScreen title={t('cliPage.tabCapabilities')}>
      {(scoped) => (choice ? <CapabilitiesPanel key={scoped.profile?.id} backend={scoped} page={provider} choice={choice} /> : null)}
    </CliSectionScreen>
  );
}
