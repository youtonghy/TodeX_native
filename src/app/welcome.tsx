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
    <SafeAreaView className="flex-1 bg-background-full">
      <View className="mx-auto flex-1 w-full max-w-md justify-between px-6 py-8">
        <View className="flex-1 items-center justify-center gap-4">
          <View className="size-16 items-center justify-center rounded-2xl bg-linear-to-b from-accent-500 to-accent-600 shadow-card">
            <Icon name="terminal-outline" size={32} className="text-white" />
          </View>
          <View className="items-center gap-2">
            <Heading size="2xl" className="text-center text-text-primary">{t('backends.welcomeTitle')}</Heading>
            <Text variant="body" tone="secondary" className="text-center">{t('backends.welcomeBody')}</Text>
          </View>
          {loadError ? <Notice status="danger" description={loadError} /> : null}
        </View>
        <View className="gap-2.5 pb-2">
          {loadError ? (
            <Button size="lg" onPress={() => { void backends.hydrate(); }}><ButtonText>{t('common.retry')}</ButtonText></Button>
          ) : (
            <Button size="lg" onPress={() => router.push('/backends/add')}><ButtonText>{t('settings.addBackend')}</ButtonText></Button>
          )}
          {__DEV__ ? (
            <Button size="lg" variant="ghost" onPress={() => router.push('/dev/diagnostics')}><ButtonText>{t('diagnostics.title')}</ButtonText></Button>
          ) : null}
        </View>
      </View>
    </SafeAreaView>
  );
}
