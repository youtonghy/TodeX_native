import { Redirect, router } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaView } from '../components/safe-area-view';
import { Icon } from '../components/icon';
import { Notice } from '../components/notice';
import { useT } from '../i18n';
import { backends } from '../session/backends';
import { useBackends } from '../session/useBackends';
import { useHasBackendsOrGroups } from '../session/useMeshGroups';
import { Button } from '../components/beui/beui/components/button';
import { Heading, Text } from '../components/text';

/** Nothing set up: no backend and no group (either is enough, neither is required). */
export default function WelcomeScreen() {
  const t = useT();
  const { loadError } = useBackends();
  const hasAny = useHasBackendsOrGroups();
  if (hasAny) return <Redirect href="/" />;
  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 justify-center gap-4 px-6">
        <Icon name="terminal-outline" size={44} className="text-foreground" />
        <Heading size="2xl">{t('backends.welcomeTitle')}</Heading>
        <Text className="text-muted">{t('backends.welcomeBody')}</Text>
        {loadError ? <Notice status="danger" description={loadError} /> : null}
      </View>
      <View className="gap-3 px-6 pb-6">
        {loadError ? (
          <Button size="lg" onPress={() => { void backends.hydrate(); }}>{t('common.retry')}</Button>
        ) : (
          <>
            <Button size="lg" onPress={() => router.push('/backends/add')}>{t('settings.addBackend')}</Button>
            <Button size="lg" variant="outline" onPress={() => router.push('/settings/mesh')}>{t('backends.welcomeJoinGroup')}</Button>
          </>
        )}
        {__DEV__ ? (
          <Button size="lg" variant="ghost" onPress={() => router.push('/dev/diagnostics')}>{t('diagnostics.title')}</Button>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
