import { transportFingerprint } from '@todex/protocol/secureChannel';
import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { Icon } from '../../../components/icon';
import { Button, ButtonText } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { Input, InputField } from '../../../components/ui/input';
import { Text } from '../../../components/ui/text';
import { useT } from '../../../i18n';
import { BACKEND_LABEL_COLORS, backendLabelColor, backends, isPaired } from '../../../session/backends';
import { links } from '../../../session/links';
import { useBackend } from '../../../session/useBackends';
import { useLinkStatus } from '../../../session/useLinks';
import { ConnectionChip } from '../../../components/backends/connection-chip';
import { Tag } from '../../../components/tag';
import { todexBuildVersion } from '../../../platform/app-version';
import { isVersionMismatch } from '../../../session/version';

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
  const connected = link.phase === 'open' || link.phase === 'connecting';
  const color = backendLabelColor(profile);
  const urlChanged = url.trim() !== '' && url.trim() !== profile.serverUrl;
  const run = (action: () => Promise<void>) => {
    setError('');
    action().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
  };

  return (
    <>
      <Stack.Screen options={{ title: profile.name }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <Field label={t('settings.name')}>
          <Input>
            <InputField
              value={name}
              onChangeText={setName}
              accessibilityLabel={t('settings.name')}
              onBlur={() => { if (name.trim() && name.trim() !== profile.name) run(() => backends.update(profile.id, { name: name.trim() })); }}
              returnKeyType="done"
            />
          </Input>
        </Field>

        <View className="gap-2">
          <Text variant="body-2" weight="medium">{t('backends.labelColor')}</Text>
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

        <Field label={t('settings.serverUrl')} hint={urlChanged && paired ? t('backends.urlChangeWarning') : undefined}>
          <Input>
            <InputField value={url} onChangeText={setUrl} accessibilityLabel={t('settings.serverUrl')} autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" />
          </Input>
        </Field>
        {urlChanged ? (
          <Button variant="outline" onPress={() => run(() => backends.update(profile.id, { serverUrl: url.trim() }))}><ButtonText>{t('backends.saveAddress')}</ButtonText></Button>
        ) : null}

        {paired ? (
          <Card className="gap-3">
            <View className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text weight="semibold">{t('settings.connection')}</Text>
                <ConnectionChip profile={profile} />
              </View>
              {link.version ? (
                <View className="flex-row flex-wrap items-center gap-2">
                  <Text variant="body-2" className="text-text-secondary">{t('backends.version', { version: link.version.version })}</Text>
                  {isVersionMismatch(todexBuildVersion(), link.version.version) ? <Tag tone="warning">{t('conn.versionMismatchShort')}</Tag> : null}
                </View>
              ) : null}
              {link.error ? <Text variant="body-2" className="text-destructive">{link.error}</Text> : null}
            </View>
            <View className="flex-row flex-wrap gap-2">
              {/* The desktop's Connect / Disconnect: a disconnected backend stays closed until connected again. */}
              {connected ? (
                <Button size="sm" variant="secondary" onPress={() => links.disconnect(profile.id)}><ButtonText>{t('settings.disconnect')}</ButtonText></Button>
              ) : !link.needsRepair ? (
                <Button size="sm" variant="secondary" onPress={() => links.connect(profile.id)}>
                  <ButtonText>{link.phase === 'error' || link.phase === 'closed' ? t('common.retry') : t('settings.connect')}</ButtonText>
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost"
                isDisabled={link.phase !== 'open'}
                onPress={() => router.push({ pathname: '/backends/[id]/history', params: { id: profile.id } })}
              >
                <ButtonText>{t('history.manage')}</ButtonText>
              </Button>
            </View>
          </Card>
        ) : null}

        <Card className="gap-3">
          <View className="gap-2">
            <Text weight="semibold">{t('pair.transportStatus')}</Text>
            <Text variant="body-2" className="text-text-secondary">
              {paired ? t('backends.transportVerifiedBy', { protocol: profile.encryptionProtocol }) : t('settings.backendUnpaired')}
            </Text>
            {paired ? (
              <View className="gap-1">
                <Text variant="body-2" className="text-text-secondary">{t('pair.transportFingerprint')}</Text>
                <Text variant="body-2" className="font-mono" selectable>{transportFingerprint(profile.encryptionProtocol, profile.encryptionPublicKey)}</Text>
              </View>
            ) : null}
          </View>
          <Button
            variant={!paired || link.needsRepair ? 'default' : 'secondary'}
            onPress={() => router.push({ pathname: '/backends/[id]/pair', params: { id: profile.id } })}
          >
            <ButtonText>{paired ? t('pair.repair') : t('backends.pair')}</ButtonText>
          </Button>
        </Card>

        {error ? <Text variant="body-2" className="text-destructive">{error}</Text> : null}

        <View className="gap-2">
          <Button variant="outline" className="border-destructive/40" isDisabled={!backends.canRemove(profile.id)} onPress={() => setConfirmRemove(true)}>
            <ButtonText className="text-destructive">{t('settings.removeBackend')}</ButtonText>
          </Button>
          {!backends.canRemove(profile.id) ? <Text variant="body-2" className="text-text-secondary">{t('settings.removeBackendLast')}</Text> : null}
        </View>
      </ScrollView>

      <Dialog
        isOpen={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={t('settings.removeBackendTitle', { name: profile.name })}
        description={t('backends.removeBody')}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirmRemove(false)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button
              variant="destructive"
              size="sm"
              onPress={() => {
                setConfirmRemove(false);
                run(async () => {
                  await backends.remove(profile.id);
                  router.dismissTo('/backends');
                });
              }}
            >
              <ButtonText>{t('common.delete')}</ButtonText>
            </Button>
          </>
        }
      />
    </>
  );
}
