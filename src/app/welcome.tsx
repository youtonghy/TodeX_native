import { Redirect, router } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaView } from '../components/safe-area-view';
import { Icon } from '../components/icon';
import { Notice } from '../components/notice';
import { Button, ButtonText } from '../components/ui/button';
import { Heading } from '../components/ui/heading';
import { Text } from '../components/ui/text';
import { useT } from '../i18n';
import { backends } from '../session/backends';
import { useBackends } from '../session/useBackends';

/** First launch: no backend yet. */
export default function WelcomeScreen() {
  const t = useT();
  const { profiles, loadError } = useBackends();
  if (profiles.length) return <Redirect href="/" />;
  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 justify-center gap-4 px-6">
        <Icon name="terminal-outline" size={44} className="text-foreground" />
        <Heading size="2xl">{t('backends.welcomeTitle')}</Heading>
        <Text className="text-muted-foreground">{t('backends.welcomeBody')}</Text>
        {loadError ? <Notice status="danger" description={loadError} /> : null}
      </View>
      <View className="gap-3 px-6 pb-6">
        {loadError ? (
          <Button size="lg" onPress={() => { void backends.hydrate(); }}><ButtonText>{t('common.retry')}</ButtonText></Button>
        ) : (
          <Button size="lg" onPress={() => router.push('/backends/add')}><ButtonText>{t('settings.addBackend')}</ButtonText></Button>
        )}
        {__DEV__ ? (
          <Button size="lg" variant="ghost" onPress={() => router.push('/dev/diagnostics')}><ButtonText>{t('diagnostics.title')}</ButtonText></Button>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
