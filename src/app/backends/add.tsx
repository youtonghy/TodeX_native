import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { Field } from '../../components/field';
import { Icon } from '../../components/icon';
import { Notice } from '../../components/notice';
import { Button, ButtonSpinner, ButtonText } from '../../components/ui/button';
import { Input, InputField } from '../../components/ui/input';
import { Text } from '../../components/ui/text';
import { useT } from '../../i18n';
import { backends } from '../../session/backends';
import { checkBackendReachable } from '../../session/reachability';

/** Add a backend: scan its pairing QR code or type its address, check it answers, then pair. */
export default function AddBackendScreen() {
  const t = useT();
  const params = useLocalSearchParams<{ url?: string }>();
  const [url, setUrl] = useState(params.url ?? '');
  const [name, setName] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');

  // The scanner comes back here with the address it read: take it over once
  // (adjusting state on a changed param during render, not in an effect).
  const [scannedUrl, setScannedUrl] = useState(params.url);
  if (params.url !== scannedUrl) {
    setScannedUrl(params.url);
    if (params.url) {
      setUrl(params.url);
      setError('');
    }
  }

  const submit = async () => {
    setChecking(true);
    setError('');
    try {
      const result = await checkBackendReachable(url);
      if (!result.ok) {
        setError(result.reason === 'invalid_url'
          ? t('pair.errInvalidUrl')
          : result.reason === 'not_todex' ? t('backends.errNotTodex') : t('backends.errUnreachable', { origin: result.origin }));
        return;
      }
      const profile = await backends.add({ name, serverUrl: result.origin });
      router.replace({ pathname: '/backends/[id]/pair', params: { id: profile.id } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      <Stack.Screen options={{ title: t('settings.addBackend') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <Button variant="outline" onPress={() => router.push('/backends/scan')}>
          <Icon name="qr-code-outline" size={18} className="text-text-primary" />
          <ButtonText>{t('backends.scanQr')}</ButtonText>
        </Button>
        <Text variant="body-2" className="text-text-secondary">{t('backends.orEnter')}</Text>
        <Field label={t('settings.serverUrl')} error={error} isRequired>
          <Input>
            <InputField
              value={url}
              onChangeText={(value) => { setUrl(value); setError(''); }}
              accessibilityLabel={t('settings.serverUrl')}
              placeholder="http://192.168.1.20:7345"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              inputMode="url"
              returnKeyType="next"
            />
          </Input>
        </Field>
        <Field label={t('settings.name')}>
          <Input>
            <InputField value={name} onChangeText={setName} accessibilityLabel={t('settings.name')} placeholder={t('backends.namePlaceholder')} returnKeyType="done" />
          </Input>
        </Field>
        {checking ? <Notice status="accent" title={t('backends.checking')} /> : null}
        <Button onPress={() => { void submit(); }} isDisabled={checking || !url.trim()}>
          {checking ? <ButtonSpinner /> : null}
          <ButtonText>{t('common.continue')}</ButtonText>
        </Button>
      </ScrollView>
    </>
  );
}
