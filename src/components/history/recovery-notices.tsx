import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { Dialog } from '../dialog';
import { Notice } from '../notice';
import { Button, ButtonText } from '../ui/button';
import { historyKeys } from '../../session';
import type { BackendProfile } from '../../session/backends';
import { recoveryMissing } from '../../session/historyKeys';
import { useStore } from '../../session/store';
import { useDismissedRecoveryNotices } from '../../session/useLinks';

/** "No recovery key" reminders, one per connected backend without one, until set up or dismissed. */
export function RecoveryNotices({ profiles }: { profiles: BackendProfile[] }) {
  const t = useT();
  const views = useStore(historyKeys.views);
  const dismissed = useDismissedRecoveryNotices();
  const [confirming, setConfirming] = useState<string | null>(null);
  const missing = profiles.filter((profile) => recoveryMissing(views[profile.id]) && !dismissed.includes(profile.id));
  if (!missing.length) return null;
  return (
    <View className="gap-3">
      {missing.map((profile) => (
        <Notice key={profile.id} status="warning" title={profile.name} description={t('history.recoveryNotice')}>
          <View className="flex-row gap-2">
            <Button size="sm" onPress={() => router.push({ pathname: '/backends/[id]/history', params: { id: profile.id, setup: 'recovery' } })}>
              <ButtonText>{t('history.recoveryNoticeSetup')}</ButtonText>
            </Button>
            <Button size="sm" variant="ghost" onPress={() => setConfirming(profile.id)}><ButtonText>{t('history.recoveryNoticeDismiss')}</ButtonText></Button>
          </View>
        </Notice>
      ))}
      <Dialog
        isOpen={confirming !== null}
        onClose={() => setConfirming(null)}
        title={t('history.recoveryNoticeDismissTitle')}
        description={t('history.recoveryNoticeDismissBodyMobile')}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirming(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button
              variant="destructive"
              size="sm"
              onPress={() => {
                if (confirming) historyKeys.dismissRecoveryNotice(confirming);
                setConfirming(null);
              }}
            >
              <ButtonText>{t('history.recoveryNoticeDismissConfirm')}</ButtonText>
            </Button>
          </>
        }
      />
    </View>
  );
}
