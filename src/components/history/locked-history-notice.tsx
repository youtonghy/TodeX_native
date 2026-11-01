import { router } from 'expo-router';
import { Alert, Button, CloseButton } from 'heroui-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { historyKeys } from '../../session';
import { grantPending } from '../../session/historyKeys';
import { useGrantWatch, useHistoryView } from '../../session/useLinks';

/**
 * Above a conversation that shows locked history: ask an authorized device
 * for access, or use the recovery key. The desktop keeps these in settings;
 * on a phone they sit where the locked rows are. Rows open by themselves
 * once a grant arrives. Closing it lasts while the conversation is open.
 */
export function LockedHistoryNotice({ backendId }: { backendId: string }) {
  const t = useT();
  const view = useHistoryView(backendId);
  useGrantWatch(backendId);
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (closed || view.status !== 'ready' || view.accessRevoked) return null;
  const pending = grantPending(view);

  const request = async () => {
    setBusy(true);
    setError('');
    try {
      await historyKeys.requestGrant(backendId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('history.actionFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Alert status="default">
      <Alert.Indicator />
      <Alert.Content className="gap-2">
        <Alert.Description>{error || t('history.lockedNotice')}</Alert.Description>
        <View className="flex-row flex-wrap gap-2">
          <Button size="sm" variant="secondary" isDisabled={busy || pending} onPress={() => { void request(); }}>
            {pending ? t('history.requestPending') : t('history.requestAccess')}
          </Button>
          <Button size="sm" variant="ghost" onPress={() => router.push({ pathname: '/backends/[id]/history', params: { id: backendId } })}>
            {t('history.useRecoveryKey')}
          </Button>
        </View>
      </Alert.Content>
      <CloseButton onPress={() => setClosed(true)} />
    </Alert>
  );
}
