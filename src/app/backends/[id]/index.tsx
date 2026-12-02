import { transportFingerprint } from '@todex/protocol/secureChannel';
import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { Icon } from '../../../components/icon';
import { useT } from '../../../i18n';
import { BACKEND_LABEL_COLORS, backendLabelColor, backends, isPaired } from '../../../session/backends';
import { links } from '../../../session/links';
import { conversationList } from '../../../session';
import { NONE_WORKSPACE_ID } from '../../../session/conversations';
import { useStore } from '../../../session/store';
import { useBackend } from '../../../session/useBackends';
import { useLinkStatus } from '../../../session/useLinks';
import { ConnectionChip } from '../../../components/backends/connection-chip';
import { Tag } from '../../../components/tag';
import { todexBuildVersion } from '../../../platform/app-version';
import { isVersionMismatch } from '../../../session/version';
import { Button } from '@todex/beui/beui/components/button';
import { Card } from '../../../components/card';
import { Text } from '../../../components/text';
import { Input } from '@todex/beui/beui/components/input';
import { AgentConfigSuggestion } from '../../../components/settings/config-sync/agent-config-suggestion';

/** One backend: name, colour, address, pairing state, removal. */
export default function BackendDetailScreen() {
  const t = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  const profile = useBackend(id);
  const link = useLinkStatus(id);
  const [name, setName] = useState(profile?.name ?? '');
  const [url, setUrl] = useState(profile?.serverUrl ?? '');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const workspaces = useStore(conversationList.byBackend, (all) => all[id]?.workspaces);
  const lostWorkspaces = useMemo(() => (workspaces ?? []).filter((workspace) => workspace.id !== NONE_WORKSPACE_ID), [workspaces]);
  const [error, setError] = useState('');

  if (!profile) return <Redirect href="/" />;
  // A group node is managed under Backend groups.
  if (profile.mesh) return <Redirect href="/settings/mesh" />;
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
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <Field label={t('settings.name')}>
          <Input value={name} onChangeText={setName} accessibilityLabel={t('settings.name')} onBlur={() => { if (name.trim() && name.trim() !== profile.name) run(() => backends.update(profile.id, { name: name.trim() })); }} returnKeyType="done" />
        </Field>

        <View className="gap-2">
          <Text size="sm" className="font-medium">{t('backends.labelColor')}</Text>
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
          <Input value={url} onChangeText={setUrl} accessibilityLabel={t('settings.serverUrl')} autoCapitalize="none" autoCorrect={false} keyboardType="url" inputMode="url" />
        </Field>
        {urlChanged ? (
          <Button variant="outline" onPress={() => run(() => backends.update(profile.id, { serverUrl: url.trim() }))}>{t('backends.saveAddress')}</Button>
        ) : null}

        {paired ? (
          <Card className="gap-3">
            <View className="gap-2">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="font-semibold">{t('settings.connection')}</Text>
                <ConnectionChip profile={profile} />
              </View>
              {link.version ? (
                <View className="flex-row flex-wrap items-center gap-2">
                  <Text size="sm" className="text-muted">{t('backends.version', { version: link.version.version })}</Text>
                  {isVersionMismatch(todexBuildVersion(), link.version.version) ? <Tag tone="warning">{t('conn.versionMismatchShort')}</Tag> : null}
                </View>
              ) : null}
              {link.error ? <Text size="sm" className="text-destructive">{link.error}</Text> : null}
            </View>
            <View className="flex-row flex-wrap gap-2">
              {/* The desktop's Connect / Disconnect: a disconnected backend stays closed until connected again. */}
              {connected ? (
                <Button size="sm" variant="secondary" onPress={() => links.disconnect(profile.id)}>{t('settings.disconnect')}</Button>
              ) : !link.needsRepair ? (
                <Button size="sm" variant="secondary" onPress={() => links.connect(profile.id)}>{link.phase === 'error' || link.phase === 'closed' ? t('common.retry') : t('settings.connect')}</Button>
              ) : null}
              <Button size="sm" variant="ghost" disabled={link.phase !== 'open'} onPress={() => router.push({ pathname: '/backends/[id]/history', params: { id: profile.id } })}>{t('history.manage')}</Button>
            </View>
          </Card>
        ) : null}

        <AgentConfigSuggestion profile={profile} />

        <Card className="gap-3">
          <View className="gap-2">
            <Text className="font-semibold">{t('pair.transportStatus')}</Text>
            <Text size="sm" className="text-muted">
              {paired ? t('backends.transportVerifiedBy', { protocol: profile.encryptionProtocol }) : t('settings.backendUnpaired')}
            </Text>
            {paired ? (
              <View className="gap-1">
                <Text size="sm" className="text-muted">{t('pair.transportFingerprint')}</Text>
                <Text size="sm" className="font-mono" selectable>{transportFingerprint(profile.encryptionProtocol, profile.encryptionPublicKey)}</Text>
              </View>
            ) : null}
          </View>
          <Button variant={!paired || link.needsRepair ? 'primary' : 'secondary'} onPress={() => router.push({ pathname: '/backends/[id]/pair', params: { id: profile.id } })}>{paired ? t('pair.repair') : t('backends.pair')}</Button>
        </Card>

        {error ? <Text size="sm" className="text-destructive">{error}</Text> : null}

        <View className="gap-2">
          <Button variant="outline" labelClassName="text-destructive" onPress={() => setConfirmRemove(true)}>{t('settings.removeBackend')}</Button>
        </View>
      </ScrollView>

      <Dialog
        isOpen={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={t('settings.removeBackendTitle', { name: profile.name })}
        description={t('backends.removeBody')}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirmRemove(false)}>{t('common.cancel')}</Button>
            <Button variant="destructive" size="sm" onPress={() => {
                setConfirmRemove(false);
                run(async () => {
                  await backends.remove(profile.id);
                  router.dismissTo('/backends');
                });
              }}>{t('common.delete')}</Button>
          </>
        }
      >
        {/* The desktop's `LostWorkspacesNote`: the workspaces that leave this device with the backend. */}
        {lostWorkspaces.length ? (
          <View className="gap-1">
            <Text size="sm" className="text-muted">{t('settings.removeBackendWorkspaces')}</Text>
            <ScrollView className="max-h-48">
              {lostWorkspaces.map((workspace) => <Text key={workspace.id} size="sm">{`• ${workspace.name}`}</Text>)}
            </ScrollView>
          </View>
        ) : null}
      </Dialog>
    </>
  );
}
