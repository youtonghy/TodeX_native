import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { Notice } from '../notice';
import { historyKeys } from '../../session';
import { grantPending } from '../../session/historyKeys';
import { useGrantWatch, useHistoryView } from '../../session/useLinks';
import { Button } from '@todex/beui/beui/components/button';

/**
 * Above a conversation that shows locked history: ask an authorized device
 * for access, or use the recovery key. The desktop keeps these in settings;
 * on a phone they sit where the locked rows are. Rows open by themselves
 * once a grant arrives. Closing it lasts while the conversation is open.
 */
export function LockedHistoryNotice({ backendId, onLeave }: {
  backendId: string;
  /** Called before the recovery page opens (a side chat closes the workbench sheet it sits in, which would cover the page). */
  onLeave?: () => void;
}) {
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
    <Notice status={error ? 'danger' : 'default'} description={error || t('history.lockedNotice')} onClose={() => setClosed(true)} closeLabel={t('common.close')}>
      <View className="flex-row flex-wrap gap-2">
        <Button size="sm" variant="secondary" disabled={busy || pending} onPress={() => { void request(); }}>{pending ? t('history.requestPending') : t('history.requestAccess')}</Button>
        <Button size="sm" variant="ghost" onPress={() => {
          onLeave?.();
          router.push({ pathname: '/backends/[id]/history', params: { id: backendId } });
        }}>{t('history.useRecoveryKey')}</Button>
      </View>
    </Notice>
  );
}
