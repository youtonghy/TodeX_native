import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';
import { Field } from '../../components/field';
import { iconSource } from '../../components/icon';
import { Notice } from '../../components/notice';
import { useT } from '../../i18n';
import { backends } from '../../session/backends';
import { nativeFetch } from '../../platform/fetch';
import { checkBackendReachable } from '../../session/reachability';
import { Button } from '../../components/beui/beui/components/button';
import { Text } from '../../components/text';
import { Input } from '../../components/beui/beui/components/input';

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
      const result = await checkBackendReachable(url, { fetchImpl: nativeFetch });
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
        <Button variant="outline" onPress={() => router.push('/backends/scan')} startIcon={iconSource('qr-code-outline')}>{t('backends.scanQr')}</Button>
        <Text size="sm" className="text-muted">{t('backends.orEnter')}</Text>
        <Field label={t('settings.serverUrl')} error={error} isRequired>
          <Input value={url} onChangeText={(value) => { setUrl(value); setError(''); }} accessibilityLabel={t('settings.serverUrl')} placeholder="http://192.168.1.20:7345" autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" returnKeyType="next" />
        </Field>
        <Field label={t('settings.name')}>
          <Input value={name} onChangeText={setName} accessibilityLabel={t('settings.name')} placeholder={t('backends.namePlaceholder')} returnKeyType="done" />
        </Field>
        {checking ? <Notice status="accent" title={t('backends.checking')} /> : null}
        <Button onPress={() => { void submit(); }} disabled={checking || !url.trim()} loading={checking}>{t('common.continue')}</Button>
      </ScrollView>
    </>
  );
}
