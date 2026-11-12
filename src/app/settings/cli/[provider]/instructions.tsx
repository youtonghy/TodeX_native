import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliInstructionsEditor } from '../../../../components/settings/cli-instructions';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { CLI_SETTINGS, hasCliSettings } from '../../../../session/cliSettings';

/** A CLI's global instructions file (CLAUDE.md / AGENTS.md) and its presets. */
export default function CliInstructionsScreen() {
  const { provider } = useLocalSearchParams<{ provider: string }>();
  if (!hasCliSettings(provider)) return <Redirect href="/settings/cli" />;
  const schema = CLI_SETTINGS[provider];
  return (
    <CliSectionScreen title={provider === 'claude-code' ? 'CLAUDE.md' : 'AGENTS.md'}>
      {(backend) => <CliInstructionsEditor key={backend.profile?.id} provider={schema.provider} api={backend.api} />}
    </CliSectionScreen>
  );
}
