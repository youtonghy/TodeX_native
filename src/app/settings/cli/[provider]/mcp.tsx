import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { PiMcpView } from '../../../../components/settings/pi-mcp';

/** Pi's global MCP servers (`mcp.json`); the desktop's tab is labelled MCP in every language. */
export default function PiMcpScreen() {
  const { provider } = useLocalSearchParams<{ provider: string }>();
  if (provider !== 'pi') return <Redirect href="/settings/cli" />;
  return (
    <CliSectionScreen title="MCP">
      {(backend) => <PiMcpView key={backend.profile?.id} api={backend.api} provider={provider} />}
    </CliSectionScreen>
  );
}
