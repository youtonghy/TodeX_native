import { useState } from 'react';
import { useT } from '../../i18n';
import { Dialog } from '../dialog';
import { Field } from '../field';
import { Checkbox } from '@todex/beui/beui/components/checkbox';
import { Button } from '@todex/beui/beui/components/button';
import { Text } from '../text';
import { Input } from '@todex/beui/beui/components/input';

export type EnteredPassword = { password: string; remember: boolean };

/**
 * Asks for an SSH host's password (the desktop's password dialog): sent once
 * with the connection, kept in the device keychain only when "remember" is on.
 */
export function SshPasswordDialog({ host, error, onSubmit, onCancel }: {
  host: string | null;
  error?: string;
  onSubmit: (entered: EnteredPassword) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const close = () => { setPassword(''); setRemember(false); onCancel(); };
  const submit = () => {
    if (!password) return;
    onSubmit({ password, remember });
    setPassword('');
    setRemember(false);
  };
  return (
    <Dialog
      isOpen={host !== null}
      onClose={close}
      title={t('ssh.remote.passwordTitle', { label: host ?? '' })}
      actions={(
        <>
          <Button variant="ghost" size="sm" onPress={close}>{t('common.cancel')}</Button>
          <Button size="sm" disabled={!password} onPress={submit}>{t('ssh.remote.connect')}</Button>
        </>
      )}
    >
      {error ? <Text size="sm" className="text-destructive">{error}</Text> : null}
      <Field label={t('ssh.remote.password')} hint={remember ? t('ssh.password.rememberHint') : t('ssh.remote.passwordHint')}>
        <Input value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} autoComplete="off" autoFocus accessibilityLabel={t('ssh.remote.password')} returnKeyType="go" onSubmitEditing={submit} />
      </Field>
      <Checkbox checked={remember} onCheckedChange={setRemember} label={t('ssh.password.remember')} />
    </Dialog>
  );
}
