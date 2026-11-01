import { Stack, router } from 'expo-router';
import { Button, Description, ListGroup, Separator } from 'heroui-native';
import { Fragment } from 'react';
import { ScrollView } from 'react-native';
import { BackendRow } from '../../components/backends/backend-row';
import { useT } from '../../i18n';
import { useBackends } from '../../session/useBackends';

export default function BackendsScreen() {
  const t = useT();
  const { profiles } = useBackends();
  return (
    <>
      <Stack.Screen options={{ title: t('settings.backendConnections') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
        <Description>{t('settings.backendListHint')}</Description>
        <ListGroup>
          {profiles.map((profile, index) => (
            <Fragment key={profile.id}>
              {index > 0 ? <Separator className="mx-4" /> : null}
              <BackendRow profile={profile} onPress={() => router.push({ pathname: '/backends/[id]', params: { id: profile.id } })} />
            </Fragment>
          ))}
        </ListGroup>
        <Button variant="secondary" onPress={() => router.push('/backends/add')}>{t('settings.addBackend')}</Button>
      </ScrollView>
    </>
  );
}
