import { Redirect, useLocalSearchParams } from 'expo-router';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import { PiSubagentTemplateEditorView } from '../../../../components/settings/pi-subagent-templates';
import { useT } from '../../../../i18n';

/** A Pi subagent template's editor; without `file` it creates one. */
export default function PiSubagentTemplateScreen() {
  const t = useT();
  const { provider, file } = useLocalSearchParams<{ provider: string; file?: string }>();
  if (provider !== 'pi') return <Redirect href="/settings/cli" />;
  return (
    <CliSectionScreen title={file ? `${file}.md` : t('piSubagentTemplates.createTitle')}>
      {(backend) => <PiSubagentTemplateEditorView key={backend.profile?.id} api={backend.api} file={file || undefined} />}
    </CliSectionScreen>
  );
}
