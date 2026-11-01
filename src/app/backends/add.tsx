import { Stack, router, useLocalSearchParams } from 'expo-router';
import { Alert, Button, Description, FieldError, Input, Label, Spinner, TextField } from 'heroui-native';
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { Icon } from '../../components/icon';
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
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <Button variant="secondary" onPress={() => router.push('/backends/scan')}>
          <Icon name="qr-code-outline" size={18} className="text-foreground" />
          <Button.Label>{t('backends.scanQr')}</Button.Label>
        </Button>
        <Description>{t('backends.orEnter')}</Description>
        <TextField isRequired isInvalid={Boolean(error)}>
          <Label>{t('settings.serverUrl')}</Label>
          <Input
            value={url}
            onChangeText={(value) => { setUrl(value); setError(''); }}
            placeholder="http://192.168.1.20:7345"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            inputMode="url"
            returnKeyType="next"
          />
          <FieldError>{error}</FieldError>
        </TextField>
        <TextField>
          <Label>{t('settings.name')}</Label>
          <Input value={name} onChangeText={setName} placeholder={t('backends.namePlaceholder')} returnKeyType="done" />
        </TextField>
        {checking ? (
          <Alert status="accent">
            <Spinner size="sm" />
            <Alert.Content>
              <Alert.Title>{t('backends.checking')}</Alert.Title>
            </Alert.Content>
          </Alert>
        ) : null}
        <Button onPress={() => { void submit(); }} isDisabled={checking || !url.trim()}>{t('common.continue')}</Button>
      </ScrollView>
    </>
  );
}
