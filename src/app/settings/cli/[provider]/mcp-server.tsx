import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { PiMcpServerScreen } from '../../../../components/settings/pi-mcp';
import { useT } from '../../../../i18n';

/** One Pi MCP server's editor; without `name` it adds one. */
export default function PiMcpServerRoute() {
  const t = useT();
  const { provider, name } = useLocalSearchParams<{ provider: string; name?: string }>();
  if (provider !== 'pi') return <Redirect href="/settings/cli" />;
  return (
    <CliSectionScreen title={name ? t('piMcp.editOf', { name }) : t('piMcp.add')}>
      {(backend) => <PiMcpServerScreen key={backend.profile?.id} api={backend.api} name={name || undefined} />}
    </CliSectionScreen>
  );
}
