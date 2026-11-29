import type { SshFailureKind } from '@todex/protocol/ssh';
import { useState } from 'react';
import { View } from 'react-native';
import { useT, type MessageKey } from '../../i18n';
import { sshLogins } from '../../session';
import type { SshLoginError, SshLoginPrompt } from '../../session/sshLogin';
import { useStore } from '../../session/store';
import { Field } from '../field';
import { Icon } from '../icon';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import { Button } from '@todex/beui/beui/components/button';
import { Card } from '../card';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';

const FAILURE_LABEL_KEYS: Record<SshFailureKind, MessageKey> = {
  hostKeyUnverified: 'ssh.failure.hostKeyUnverified',
  hostKeyChanged: 'ssh.failure.hostKeyChanged',
  authenticationFailed: 'ssh.failure.authenticationFailed',
  unreachable: 'ssh.failure.unreachable',
  timedOut: 'ssh.failure.timedOut',
  other: 'ssh.failure.other',
};

function errorText(error: SshLoginError, t: ReturnType<typeof useT>): string {
  const reason = error.failure ? t(FAILURE_LABEL_KEYS[error.failure]) : error.message ?? '';
  return error.saved ? t('sshLogin.savedFailed', { reason }) : t('sshLogin.failed', { reason });
}

function LoginCard({ prompt, conversationTitle }: { prompt: SshLoginPrompt; conversationTitle: string }) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!password || busy) return;
    setBusy(true);
    await sshLogins.submit(prompt, password, remember);
    setBusy(false);
  };
  return (
    <Card size="sm" className="gap-3">
      <View className="flex-row items-start gap-2">
        <Icon name="key-outline" size={16} className="mt-0.5 text-muted" />
        <View className="min-w-0 flex-1">
          <Text className="font-semibold">{t('ssh.remote.passwordTitle', { label: prompt.host })}</Text>
          <Text size="sm" className="text-muted">{t('sshLogin.description', { conversation: conversationTitle })}</Text>
        </View>
      </View>
      {prompt.error ? <Text size="sm" className="text-destructive">{errorText(prompt.error, t)}</Text> : null}
      <Field label={t('ssh.remote.password')} hint={remember ? t('ssh.password.rememberHint') : t('ssh.remote.passwordHint')}>
        <Input value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" accessibilityLabel={t('ssh.remote.password')} returnKeyType="go" onSubmitEditing={() => { void submit(); }} />
      </Field>
      <Checkbox checked={remember} onCheckedChange={setRemember} label={t('ssh.password.remember')} />
      <View className="flex-row justify-end gap-2">
        <Button size="sm" variant="ghost" onPress={() => sshLogins.decline(prompt)}>{t('common.cancel')}</Button>
        <Button size="sm" disabled={!password || busy} onPress={() => { void submit(); }} loading={busy}>{t('ssh.remote.connect')}</Button>
      </View>
    </Card>
  );
}

/**
 * The SSH logins the conversation's agent waits on, above the composer (the
 * desktop asks in a dialog from any conversation; the phone asks in the one
 * that is open). Saved passwords are tried first, without asking.
 */
export function SshLoginCards({ backendId, conversationId, conversationTitle }: { backendId: string; conversationId: string; conversationTitle: string }) {
  const prompts = useStore(sshLogins.prompts);
  const mine = prompts.filter((prompt) => prompt.backendId === backendId && prompt.conversationId === conversationId);
  return mine.map((prompt) => <LoginCard key={prompt.requestId} prompt={prompt} conversationTitle={conversationTitle} />);
}
