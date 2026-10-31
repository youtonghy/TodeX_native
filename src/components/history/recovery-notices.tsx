import { router } from 'expo-router';
import { Alert, Button, Dialog } from 'heroui-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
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
        <Alert key={profile.id} status="warning">
          <Alert.Indicator />
          <Alert.Content className="gap-2">
            <Alert.Title>{profile.name}</Alert.Title>
            <Alert.Description>{t('history.recoveryNotice')}</Alert.Description>
            <View className="flex-row gap-2">
              <Button size="sm" onPress={() => router.push({ pathname: '/backends/[id]/history', params: { id: profile.id, setup: 'recovery' } })}>
                {t('history.recoveryNoticeSetup')}
              </Button>
              <Button size="sm" variant="ghost" onPress={() => setConfirming(profile.id)}>{t('history.recoveryNoticeDismiss')}</Button>
            </View>
          </Alert.Content>
        </Alert>
      ))}
      <Dialog isOpen={confirming !== null} onOpenChange={(open) => { if (!open) setConfirming(null); }}>
        <Dialog.Portal>
          <Dialog.Overlay />
          <Dialog.Content>
            <View className="mb-5 gap-1.5">
              <Dialog.Title>{t('history.recoveryNoticeDismissTitle')}</Dialog.Title>
              <Dialog.Description>{t('history.recoveryNoticeDismissBodyMobile')}</Dialog.Description>
            </View>
            <View className="flex-row justify-end gap-3">
              <Button variant="ghost" size="sm" onPress={() => setConfirming(null)}>{t('common.cancel')}</Button>
              <Button
                variant="danger-soft"
                size="sm"
                onPress={() => {
                  if (confirming) historyKeys.dismissRecoveryNotice(confirming);
                  setConfirming(null);
                }}
              >
                {t('history.recoveryNoticeDismissConfirm')}
              </Button>
            </View>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog>
    </View>
  );
}
