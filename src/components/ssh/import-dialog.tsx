import type { SshHostImportResult } from '@todex/protocol/ssh';
import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { useT } from '../../i18n';
import { sshHosts } from '../../session';
import { Dialog } from '../dialog';
import { Field } from '../field';
import { Notice } from '../notice';
import { Text } from '../text';
import { TextArea } from '../text-area';

/**
 * Pastes an `ssh_config` snippet into TodeX-managed hosts on one backend
 * (the desktop's `SshImportDialog`): the backend reports what it created and
 * what it could not import.
 */
export function SshImportDialog({ backendId, isOpen, onClose }: { backendId: string; isOpen: boolean; onClose: () => void }) {
  const t = useT();
  const [text, setText] = useState('');
  const [result, setResult] = useState<SshHostImportResult | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const close = () => {
    setText('');
    setResult(null);
    setError('');
    onClose();
  };
  const submit = async () => {
    if (!text.trim()) return;
    setSaving(true);
    setError('');
    try {
      setResult(await sshHosts.importConfig(backendId, text));
    } catch (failure) {
      setError(failure instanceof Error && failure.message ? failure.message : t('ssh.import.failed'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog
      isOpen={isOpen}
      onClose={close}
      title={t('ssh.import.title')}
      actions={result ? <Button onPress={close}>{t('ssh.done')}</Button> : (
        <>
          <Button variant="outline" onPress={close}>{t('common.cancel')}</Button>
          <Button disabled={saving || !text.trim()} loading={saving} onPress={() => { void submit(); }}>{t('ssh.import.submit')}</Button>
        </>
      )}
    >
      {result ? (
        <View className="gap-2">
          <Text>{t('ssh.import.created', { count: result.hosts.length })}</Text>
          {result.hosts.map((host) => (
            <Text key={host.alias} size="sm" className="font-mono" selectable>
              {`${host.alias} → ${host.user ? `${host.user}@` : ''}${host.hostName}${host.port ? `:${host.port}` : ''}`}
            </Text>
          ))}
          {result.errors.length ? (
            <Notice status="warning" title={t('ssh.import.errors', { count: result.errors.length })} description={result.errors.map((item) => `• ${item}`).join('\n')} />
          ) : null}
        </View>
      ) : (
        <Field label={t('ssh.import.label')} hint={t('ssh.import.hint')} error={error}>
          <TextArea
            value={text}
            onChangeText={setText}
            accessibilityLabel={t('ssh.import.label')}
            placeholder={'Host prod\n  HostName 203.0.113.10\n  User deploy\n  Port 2222'}
            autoCapitalize="none"
            autoCorrect={false}
            inputClassName="min-h-40 font-mono text-sm"
          />
        </Field>
      )}
    </Dialog>
  );
}
