import { transportFingerprint } from '@todex/protocol/secureChannel';
import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Description, Dialog, FieldError, Input, Label, TextField, Typography } from 'heroui-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Icon } from '../../../components/icon';
import { useT } from '../../../i18n';
import { BACKEND_LABEL_COLORS, backendLabelColor, backends, isPaired } from '../../../session/backends';
import { links } from '../../../session/links';
import { useBackend } from '../../../session/useBackends';
import { useLinkStatus } from '../../../session/useLinks';
import { ConnectionChip } from '../../../components/backends/connection-chip';

/** One backend: name, colour, address, pairing state, removal. */
export default function BackendDetailScreen() {
  const t = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  const profile = useBackend(id);
  const link = useLinkStatus(id);
  const [name, setName] = useState(profile?.name ?? '');
  const [url, setUrl] = useState(profile?.serverUrl ?? '');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState('');

  if (!profile) return <Redirect href="/" />;
  const paired = isPaired(profile);
  const color = backendLabelColor(profile);
  const urlChanged = url.trim() !== '' && url.trim() !== profile.serverUrl;
  const run = (action: () => Promise<void>) => {
    setError('');
    action().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
  };

  return (
    <>
      <Stack.Screen options={{ title: profile.name }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <TextField>
          <Label>{t('settings.name')}</Label>
          <Input
            value={name}
            onChangeText={setName}
            onBlur={() => { if (name.trim() && name.trim() !== profile.name) run(() => backends.update(profile.id, { name: name.trim() })); }}
            returnKeyType="done"
          />
        </TextField>

        <View className="gap-2">
          <Label>{t('backends.labelColor')}</Label>
          <View className="flex-row flex-wrap gap-3">
            {BACKEND_LABEL_COLORS.map((value) => (
              <Pressable
                key={value}
                accessibilityRole="radio"
                accessibilityState={{ selected: value === color }}
                onPress={() => run(() => backends.update(profile.id, { labelColor: value }))}
                className="size-8 items-center justify-center rounded-full"
                style={{ backgroundColor: value }}
              >
                {value === color ? <Icon name="checkmark" size={16} className="text-white" /> : null}
              </Pressable>
            ))}
          </View>
        </View>

        <TextField>
          <Label>{t('settings.serverUrl')}</Label>
          <Input value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" />
          {urlChanged && paired ? <Description>{t('backends.urlChangeWarning')}</Description> : null}
        </TextField>
        {urlChanged ? (
          <Button variant="secondary" onPress={() => run(() => backends.update(profile.id, { serverUrl: url.trim() }))}>{t('backends.saveAddress')}</Button>
        ) : null}

        {paired ? (
          <Card variant="secondary">
            <Card.Body className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Card.Title>{t('settings.connection')}</Card.Title>
                <ConnectionChip profile={profile} />
              </View>
              {link.version ? <Card.Description>{t('backends.version', { version: link.version.version })}</Card.Description> : null}
              {link.error ? <Card.Description className="text-danger">{link.error}</Card.Description> : null}
            </Card.Body>
            <Card.Footer className="gap-2">
              {link.phase !== 'open' && !link.needsRepair ? (
                <Button size="sm" variant="secondary" onPress={() => links.retry(profile.id)}>{t('common.retry')}</Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                isDisabled={link.phase !== 'open'}
                onPress={() => router.push({ pathname: '/backends/[id]/history', params: { id: profile.id } })}
              >
                {t('history.manage')}
              </Button>
            </Card.Footer>
          </Card>
        ) : null}

        <Card variant="secondary">
          <Card.Body className="gap-2">
            <Card.Title>{t('pair.transportStatus')}</Card.Title>
            <Card.Description>
              {paired ? t('backends.transportVerifiedBy', { protocol: profile.encryptionProtocol }) : t('settings.backendUnpaired')}
            </Card.Description>
            {paired ? (
              <View className="gap-1">
                <Card.Description>{t('pair.transportFingerprint')}</Card.Description>
                <Typography.Code selectable>{transportFingerprint(profile.encryptionProtocol, profile.encryptionPublicKey)}</Typography.Code>
              </View>
            ) : null}
          </Card.Body>
          <Card.Footer>
            <Button
              variant={!paired || link.needsRepair ? 'primary' : 'secondary'}
              onPress={() => router.push({ pathname: '/backends/[id]/pair', params: { id: profile.id } })}
            >
              {paired ? t('pair.repair') : t('backends.pair')}
            </Button>
          </Card.Footer>
        </Card>

        {error ? <FieldError isInvalid>{error}</FieldError> : null}

        <View className="gap-2">
          <Button variant="danger-soft" isDisabled={!backends.canRemove(profile.id)} onPress={() => setConfirmRemove(true)}>
            {t('settings.removeBackend')}
          </Button>
          {!backends.canRemove(profile.id) ? <Description>{t('settings.removeBackendLast')}</Description> : null}
        </View>
      </ScrollView>

      <Dialog isOpen={confirmRemove} onOpenChange={setConfirmRemove}>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content>
            <View className="mb-5 gap-1.5">
              <Dialog.Title>{t('settings.removeBackendTitle', { name: profile.name })}</Dialog.Title>
              <Dialog.Description>{t('backends.removeBody')}</Dialog.Description>
            </View>
            <View className="flex-row justify-end gap-3">
              <Button variant="ghost" size="sm" onPress={() => setConfirmRemove(false)}>{t('common.cancel')}</Button>
              <Button
                variant="danger"
                size="sm"
                onPress={() => {
                  setConfirmRemove(false);
                  run(async () => {
                    await backends.remove(profile.id);
                    router.dismissTo('/backends');
                  });
                }}
              >
                {t('common.delete')}
              </Button>
            </View>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog>
    </>
  );
}
