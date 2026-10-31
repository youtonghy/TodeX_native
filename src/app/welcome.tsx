import { Redirect, router } from 'expo-router';
import { Alert, Button, Typography } from 'heroui-native';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon } from '../components/icon';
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
        <Icon name="terminal-outline" size={44} className="text-accent" />
        <Typography.Heading type="h2">{t('backends.welcomeTitle')}</Typography.Heading>
        <Typography.Paragraph color="muted">{t('backends.welcomeBody')}</Typography.Paragraph>
        {loadError ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>{loadError}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}
      </View>
      <View className="gap-3 px-6 pb-6">
        {loadError ? (
          <Button onPress={() => { void backends.hydrate(); }}>{t('common.retry')}</Button>
        ) : (
          <Button onPress={() => router.push('/backends/add')}>{t('settings.addBackend')}</Button>
        )}
        {__DEV__ ? (
          <Button variant="ghost" onPress={() => router.push('/dev/diagnostics')}>{t('diagnostics.title')}</Button>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
