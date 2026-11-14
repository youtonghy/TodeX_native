import { useState } from 'react';
import { useT } from '../../i18n';
import { Dialog } from '../dialog';
import { Field } from '../field';
import { Button, ButtonText } from '../ui/button';
import { Checkbox, CheckboxIcon, CheckboxIndicator, CheckboxLabel } from '../ui/checkbox';
import { Input, InputField } from '../ui/input';
import { Text } from '../ui/text';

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
          <Button variant="ghost" size="sm" onPress={close}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button size="sm" isDisabled={!password} onPress={submit}><ButtonText>{t('ssh.remote.connect')}</ButtonText></Button>
        </>
      )}
    >
      {error ? <Text variant="body-2" className="text-destructive">{error}</Text> : null}
      <Field label={t('ssh.remote.password')} hint={remember ? t('ssh.password.rememberHint') : t('ssh.remote.passwordHint')}>
        <Input>
          <InputField
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            autoFocus
            accessibilityLabel={t('ssh.remote.password')}
            returnKeyType="go"
            onSubmitEditing={submit}
          />
        </Input>
      </Field>
      <Checkbox value="remember" isChecked={remember} onChange={setRemember}>
        <CheckboxIndicator><CheckboxIcon /></CheckboxIndicator>
        <CheckboxLabel>{t('ssh.password.remember')}</CheckboxLabel>
      </Checkbox>
    </Dialog>
  );
}
