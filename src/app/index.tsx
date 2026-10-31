import { Redirect, Stack, router } from 'expo-router';
import { Button, ListGroup, Separator } from 'heroui-native';
import { Fragment } from 'react';
import { ScrollView } from 'react-native';
import { BackendRow } from '../components/backends/backend-row';
import { RecoveryNotices } from '../components/history/recovery-notices';
import { Icon } from '../components/icon';
import { useT } from '../i18n';
import { useBackends } from '../session/useBackends';

/** Home. Until the conversation list lands, it lists the backends. */
export default function HomeScreen() {
  const t = useT();
  const { profiles } = useBackends();
  if (!profiles.length) return <Redirect href="/welcome" />;
  return (
    <>
      <Stack.Screen
        options={{
          title: t('app.name'),
          headerRight: () => (
            <Button size="sm" variant="ghost" isIconOnly accessibilityLabel={t('settings.backendConnections')} onPress={() => router.push('/backends')}>
              <Icon name="server-outline" size={20} className="text-foreground" />
            </Button>
          ),
        }}
      />
      <ScrollView className="flex-1 bg-background" contentContainerClassName="gap-4 p-4">
        <RecoveryNotices profiles={profiles} />
        <ListGroup>
          {profiles.map((profile, index) => (
            <Fragment key={profile.id}>
              {index > 0 ? <Separator className="mx-4" /> : null}
              <BackendRow profile={profile} onPress={() => router.push({ pathname: '/backends/[id]', params: { id: profile.id } })} />
            </Fragment>
          ))}
        </ListGroup>
        {__DEV__ ? (
          <Button variant="ghost" onPress={() => router.push('/dev/diagnostics')}>{t('diagnostics.title')}</Button>
        ) : null}
      </ScrollView>
    </>
  );
}
