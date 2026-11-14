import type { NativeHistoryProvider, NativeHistoryTranscript } from '@todex/protocol/v2';
import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Notice } from '../../../../components/notice';
import { CliSectionScreen } from '../../../../components/settings/cli-section-screen';
import type { PanelBackend } from '../../../../components/settings/backend-scope';
import { Button, ButtonText } from '../../../../components/ui/button';
import { Spinner } from '../../../../components/ui/spinner';
import { Text } from '../../../../components/ui/text';
import { useT } from '../../../../i18n';
import { formatDateTime, nativeHistoryProvider } from '../../../../session/nativeHistory';

/** The last messages of one of a CLI's own sessions, read only (the desktop's `TranscriptModal`). */
export default function NativeTranscriptScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ provider: string; id: string }>();
  const provider = nativeHistoryProvider(params.provider);
  if (!provider || !params.id) return <Redirect href="/settings/cli" />;
  return (
    <CliSectionScreen title={t('cleanup.untitledSession')}>
      {(backend) => <Transcript key={backend.profile?.id} backend={backend} provider={provider} id={params.id} />}
    </CliSectionScreen>
  );
}

function Transcript({ backend, provider, id }: { backend: PanelBackend; provider: NativeHistoryProvider; id: string }) {
  const t = useT();
  const [transcript, setTranscript] = useState<NativeHistoryTranscript>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const { api } = backend;
  useEffect(() => {
    const client = api();
    if (!client) return;
    let current = true;
    client.getNativeHistoryTranscript(provider, id).then(
      (next) => { if (current) setTranscript(next); },
      (reason: unknown) => { if (current) setError(reason instanceof Error ? reason.message : t('cleanup.transcriptFailed')); },
    );
    return () => { current = false; };
  }, [api, attempt, id, provider, t]);

  if (error) {
    return (
      <Notice status="danger" title={t('cleanup.transcriptFailed')} description={error}>
        <View className="flex-row">
          <Button size="sm" variant="secondary" onPress={() => { setError(undefined); setAttempt((count) => count + 1); }}><ButtonText>{t('cliSettings.retry')}</ButtonText></Button>
        </View>
      </Notice>
    );
  }
  if (!transcript) return <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cap.loading')} /></View>;

  const roleLabel = { user: t('cleanup.roleUser'), assistant: t('cleanup.roleAssistant'), tool: t('cleanup.roleTool'), system: t('cleanup.roleSystem') };
  return (
    <View className="gap-3">
      <Stack.Screen options={{ title: transcript.title || t('cleanup.untitledSession') }} />
      {transcript.cwd ? <Text variant="body-2" numberOfLines={2} selectable className="font-mono text-text-secondary">{transcript.cwd}</Text> : null}
      {transcript.truncated ? <Text variant="body-2" className="text-text-secondary">{t('cleanup.transcriptTruncated', { shown: transcript.messages.length, total: transcript.totalMessages })}</Text> : null}
      {transcript.messages.length === 0 ? <Text className="text-text-secondary">{t('cleanup.transcriptEmpty')}</Text> : null}
      {transcript.messages.map((message, index) => (
        <View
          key={index}
          className={`gap-1 rounded-2xl px-3 py-2 ${message.role === 'user' ? 'bg-background-secondary-default' : message.role === 'tool' ? 'border border-separator-border' : ''}`}
        >
          <Text variant="caption-1" weight="semibold" className="text-text-secondary">
            {`${roleLabel[message.role]}${message.at ? ` · ${formatDateTime(message.at)}` : ''}`}
          </Text>
          <Text variant={message.role === 'tool' ? 'caption-1' : 'body'} selectable className={message.role === 'tool' ? 'font-mono' : undefined}>{message.text}</Text>
        </View>
      ))}
    </View>
  );
}
