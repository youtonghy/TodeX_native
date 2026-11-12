import { useLocalSearchParams } from 'expo-router';
import { McpEditor } from '../../../../components/settings/capability-editors';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { useT } from '../../../../i18n';

/** Adds or edits an MCP server entry of a CLI page (or, with provider `common`, the shared page). */
export default function McpEditorScreen() {
  const t = useT();
  const { provider, target, resourceId, name } = useLocalSearchParams<{ provider: string; target?: string; resourceId?: string; name?: string }>();
  return (
    <CliSectionScreen title={resourceId ? t('cap.editMcp', { name: name ?? '' }) : t('cap.newMcp')}>
      {(backend) => <McpEditor key={backend.profile?.id} backend={backend} page={provider} target={target} resourceId={resourceId} />}
    </CliSectionScreen>
  );
}
