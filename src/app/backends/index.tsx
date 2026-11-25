import { Stack, router } from 'expo-router';
import { ScrollView } from 'react-native';
import { BackendRow } from '../../components/backends/backend-row';
import { ListGroup } from '../../components/list-group';
import { useT } from '../../i18n';
import { isPointToPoint } from '../../session/backends';
import { useBackends } from '../../session/useBackends';
import { Notice } from '../../components/notice';
import { Button } from '../../components/beui/beui/components/button';
import { Text } from '../../components/text';
import { ConfigSyncEntry } from '../../components/settings/config-sync/config-sync-entry';

export default function BackendsScreen() {
  const t = useT();
  // Group nodes are listed under Backend groups only.
  const profiles = useBackends().profiles.filter(isPointToPoint);
  return (
    <>
      <Stack.Screen options={{ title: t('settings.backendConnections') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
        <Text size="sm" className="text-muted">{t('settings.backendListHint')}</Text>
        {profiles.length ? (
          <ListGroup>
            {profiles.map((profile) => (
              <BackendRow key={profile.id} profile={profile} onPress={() => router.push({ pathname: '/backends/[id]', params: { id: profile.id } })} />
            ))}
          </ListGroup>
        ) : (
          <Notice title={t('settings.noPointToPoint')} description={t('settings.noPointToPointHint')} />
        )}
        <Button variant="outline" onPress={() => router.push('/backends/add')}>{t('settings.addBackend')}</Button>
        {/* As on the desktop, under the backend list; group nodes take part too. */}
        <ConfigSyncEntry />
      </ScrollView>
    </>
  );
}
