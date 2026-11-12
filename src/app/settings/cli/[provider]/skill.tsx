import { useLocalSearchParams } from 'expo-router';
import { SkillEditor } from '../../../../components/settings/capability-editors';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { useT } from '../../../../i18n';

/** Creates or edits a skill of a CLI page (or, with provider `common`, the shared page). */
export default function SkillEditorScreen() {
  const t = useT();
  const { provider, target, resourceId, name } = useLocalSearchParams<{ provider: string; target?: string; resourceId?: string; name?: string }>();
  return (
    <CliSectionScreen title={resourceId ? t('cap.editSkill', { name: name ?? '' }) : t('cap.newSkill')}>
      {(backend) => <SkillEditor key={backend.profile?.id} backend={backend} page={provider} target={target} resourceId={resourceId} />}
    </CliSectionScreen>
  );
}
