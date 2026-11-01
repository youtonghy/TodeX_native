import { router } from 'expo-router';
import { Alert, Button } from 'heroui-native';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { historyKeys } from '../../session';
import type { BackendProfile } from '../../session/backends';
import { incomingGrants } from '../../session/historyKeys';
import { useStore } from '../../session/store';

/** One reminder per backend where another device waits for this one to share older history; gone once handled. */
export function GrantNotices({ profiles }: { profiles: BackendProfile[] }) {
  const t = useT();
  const views = useStore(historyKeys.views);
  const waiting = profiles.filter((profile) => incomingGrants(views[profile.id]).length > 0);
  if (!waiting.length) return null;
  return (
    <View className="gap-3">
      {waiting.map((profile) => (
        <Alert key={profile.id} status="accent">
          <Alert.Indicator />
          <Alert.Content className="gap-2">
            <Alert.Title>{t('history.pendingGrants')}</Alert.Title>
            <Alert.Description>{t('history.grantNotice', { backend: profile.name })}</Alert.Description>
            <View className="flex-row">
              <Button size="sm" onPress={() => router.push({ pathname: '/backends/[id]/history', params: { id: profile.id } })}>
                {t('history.grantNoticeAction')}
              </Button>
            </View>
          </Alert.Content>
        </Alert>
      ))}
    </View>
  );
}
