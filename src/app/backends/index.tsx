import { Stack, router } from 'expo-router';
import { ScrollView } from 'react-native';
import { BackendRow } from '../../components/backends/backend-row';
import { ListGroup } from '../../components/list-group';
import { Button, ButtonText } from '../../components/ui/button';
import { Text } from '../../components/ui/text';
import { useT } from '../../i18n';
import { useBackends } from '../../session/useBackends';

export default function BackendsScreen() {
  const t = useT();
  const { profiles } = useBackends();
  return (
    <>
      <Stack.Screen options={{ title: t('settings.backendConnections') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-4 p-4">
        <Text variant="body-2" tone="secondary" className="px-3">{t('settings.backendListHint')}</Text>
        <ListGroup>
          {profiles.map((profile) => (
            <BackendRow key={profile.id} profile={profile} onPress={() => router.push({ pathname: '/backends/[id]', params: { id: profile.id } })} />
          ))}
        </ListGroup>
        <Button variant="secondary" onPress={() => router.push('/backends/add')}><ButtonText>{t('settings.addBackend')}</ButtonText></Button>
      </ScrollView>
    </>
  );
}
