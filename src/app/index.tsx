import { Link } from 'expo-router';
import { Button, Typography } from 'heroui-native';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useT } from '../i18n';

export default function HomeScreen() {
  const t = useT();
  return (
    <SafeAreaView className="flex-1 bg-background">
      <View className="flex-1 items-center justify-center gap-3 px-6">
        <Typography.Heading type="h1">{t('app.name')}</Typography.Heading>
        <Typography.Paragraph color="muted" align="center">{t('app.tagline')}</Typography.Paragraph>
        {__DEV__ ? (
          <Link href="/dev/diagnostics" asChild>
            <Button variant="secondary" className="mt-6">{t('diagnostics.title')}</Button>
          </Link>
        ) : null}
      </View>
    </SafeAreaView>
  );
}
