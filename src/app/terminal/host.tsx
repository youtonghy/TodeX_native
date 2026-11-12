import type { ManagedHost, SshAuthMethod } from '@todex/protocol/ssh';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Field } from '../../components/field';
import { Notice } from '../../components/notice';
import { Button, ButtonSpinner, ButtonText } from '../../components/ui/button';
import { Input, InputField } from '../../components/ui/input';
import { Text } from '../../components/ui/text';
import { useT } from '../../i18n';
import { sshHosts } from '../../session';

/** `ssh <alias>` takes one word (the desktop's alias rule). */
const ALIAS = /^[A-Za-z0-9._@-]+$/;

/** Port text as a number: empty is the default 22; anything but 1–65535 is invalid. */
function parsePort(text: string): number | undefined | null {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  const port = Number(trimmed);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

function TextField({ label, hint, value, onChange, error, placeholder, keyboardType }: {
  label: string; hint?: string; value: string; onChange: (value: string) => void; error?: string; placeholder?: string;
  keyboardType?: 'default' | 'number-pad';
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      <Input>
        <InputField
          value={value}
          onChangeText={onChange}
          accessibilityLabel={label}
          placeholder={placeholder}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType={keyboardType}
        />
      </Input>
    </Field>
  );
}

/**
 * Adds or edits a TodeX-managed SSH host (`$DATA_DIR/ssh/hosts.conf` on the
 * backend's machine; the desktop's `SshHostFormDialog` without the key picker).
 * Hosts from `~/.ssh/config` are edited there, not here.
 */
export default function SshHostFormScreen() {
  const t = useT();
  const { backendId, alias: editing } = useLocalSearchParams<{ backendId: string; alias?: string }>();
  const [initial] = useState<ManagedHost | undefined>(() => sshHosts.get(backendId).hosts.find((host) => host.alias === editing)?.managed);
  const [alias, setAlias] = useState(initial?.alias ?? '');
  const [hostName, setHostName] = useState(initial?.hostName ?? '');
  const [user, setUser] = useState(initial?.user ?? '');
  const [port, setPort] = useState(initial?.port ? String(initial.port) : '');
  const [identityFile, setIdentityFile] = useState(initial?.identityFile ?? '');
  const [proxyJump, setProxyJump] = useState(initial?.proxyJump ?? '');
  const [authMethod, setAuthMethod] = useState<SshAuthMethod>(initial?.authMethod ?? 'key');
  const [errors, setErrors] = useState<{ alias?: string; hostName?: string; port?: string }>({});
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');

  const save = async () => {
    const parsedPort = parsePort(port);
    const next = {
      alias: !ALIAS.test(alias.trim()) ? t('ssh.hostForm.aliasInvalid') : undefined,
      hostName: !hostName.trim() ? t('ssh.hostForm.hostNameRequired') : undefined,
      port: parsedPort === null ? t('ssh.portInvalid') : undefined,
    };
    setErrors(next);
    if (next.alias || next.hostName || next.port) return;
    // Options the form does not show are kept as they were.
    const host: ManagedHost = {
      ...(initial?.options ? { options: initial.options } : {}),
      alias: alias.trim(),
      hostName: hostName.trim(),
      ...(user.trim() ? { user: user.trim() } : {}),
      ...(parsedPort ? { port: parsedPort } : {}),
      ...(identityFile.trim() && authMethod === 'key' ? { identityFile: identityFile.trim() } : {}),
      ...(proxyJump.trim() ? { proxyJump: proxyJump.trim() } : {}),
      ...(authMethod === 'password' ? { authMethod } : {}),
    };
    setSaving(true);
    setFailure('');
    try {
      await sshHosts.save(backendId, host, editing);
      router.back();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: editing ? t('ssh.hostForm.editTitle') : t('ssh.hostForm.addTitle') }} />
      <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="automatic" contentContainerClassName="gap-4 p-4" keyboardShouldPersistTaps="handled">
        {failure ? <Notice status="danger" title={t('ssh.hostForm.saveFailed')} description={failure} /> : null}
        <TextField label={t('ssh.hostForm.alias')} hint={t('ssh.hostForm.aliasHint')} value={alias} onChange={setAlias} error={errors.alias} />
        <TextField label={t('ssh.hostForm.hostName')} value={hostName} onChange={setHostName} error={errors.hostName} placeholder="192.168.1.10" />
        <TextField label={t('ssh.hostForm.user')} value={user} onChange={setUser} />
        <TextField label={t('ssh.hostForm.port')} hint={t('ssh.hostForm.portHint')} value={port} onChange={setPort} error={errors.port} keyboardType="number-pad" />
        <View className="gap-2">
          <Text size="sm" className="font-medium">{t('ssh.hostForm.authMethod')}</Text>
          <View className="flex-row gap-2">
            {(['key', 'password'] as const).map((method) => (
              <Pressable
                key={method}
                accessibilityRole="radio"
                accessibilityState={{ checked: authMethod === method }}
                onPress={() => setAuthMethod(method)}
                className={`rounded-full px-3 py-1.5 ${authMethod === method ? 'bg-primary' : 'bg-muted'}`}
              >
                <Text size="sm" className={authMethod === method ? 'text-primary-foreground' : 'text-foreground'}>
                  {method === 'key' ? t('ssh.hostForm.authKey') : t('ssh.hostForm.authPassword')}
                </Text>
              </Pressable>
            ))}
          </View>
          {authMethod === 'password' ? <Text size="xs" className="text-muted-foreground">{t('ssh.hostForm.authPasswordHint')}</Text> : null}
        </View>
        {authMethod === 'key' ? <TextField label={t('ssh.hostForm.identityFile')} value={identityFile} onChange={setIdentityFile} placeholder="~/.ssh/id_ed25519" /> : null}
        <TextField label={t('ssh.hostForm.proxyJump')} hint={t('ssh.hostForm.proxyJumpHint')} value={proxyJump} onChange={setProxyJump} />
        <Button onPress={() => { void save(); }} isDisabled={saving}>
          {saving ? <ButtonSpinner /> : null}
          <ButtonText>{t('common.save')}</ButtonText>
        </Button>
      </ScrollView>
    </>
  );
}
