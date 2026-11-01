import { router } from 'expo-router';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { Notice } from '../notice';
import { Button, ButtonText } from '../ui/button';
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
        <Notice key={profile.id} status="accent" title={t('history.pendingGrants')} description={t('history.grantNotice', { backend: profile.name })}>
          <View className="flex-row">
            <Button size="sm" onPress={() => router.push({ pathname: '/backends/[id]/history', params: { id: profile.id } })}>
              <ButtonText>{t('history.grantNoticeAction')}</ButtonText>
            </Button>
          </View>
        </Notice>
      ))}
    </View>
  );
}
