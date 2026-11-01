import type { HistoryGrant } from '@todex/protocol/historyEncryption';
import { Fragment, useState } from 'react';
import { View } from 'react-native';
import { useT } from '../../i18n';
import { Dialog } from '../dialog';
import { Button, ButtonText } from '../ui/button';
import { Card } from '../ui/card';
import { Divider } from '../ui/divider';
import { Spinner } from '../ui/spinner';
import { Text } from '../ui/text';
import { historyKeys } from '../../session';
import { grantRunKey, incomingGrants } from '../../session/historyKeys';
import { useStore } from '../../session/store';
import { useHistoryView } from '../../session/useLinks';

const deviceName = (grant: HistoryGrant) => grant.deviceId || grant.rid.slice(0, 8);
const requestedAt = (grant: HistoryGrant) => {
  const time = new Date(grant.requestedAt);
  return Number.isNaN(time.getTime()) ? grant.requestedAt : time.toLocaleString();
};

/**
 * Other devices asking for older history (the desktop panel's "pending
 * grants"): authorize after a confirmation, with progress, pause and
 * resume, or dismiss.
 */
export function PendingGrants({ backendId, disabled, onResult }: {
  backendId: string;
  disabled: boolean;
  onResult: (result: { status: 'success' | 'danger'; text: string }) => void;
}) {
  const t = useT();
  const view = useHistoryView(backendId);
  const runs = useStore(historyKeys.grantRuns);
  const [confirming, setConfirming] = useState<HistoryGrant | null>(null);
  const [dismissing, setDismissing] = useState<string | null>(null);
  const grants = incomingGrants(view);
  if (!grants.length) return null;

  const failed = (error: unknown, fallback: string) => onResult({ status: 'danger', text: error instanceof Error ? error.message : fallback });
  const authorize = (grant: HistoryGrant) => {
    historyKeys.authorizeGrant(backendId, grant)
      .then(() => {
        // A paused run ends without an error thrown; only a finished one is reported.
        if (!historyKeys.grantRuns.get()[grantRunKey(backendId, grant.grantId)]?.error) onResult({ status: 'success', text: t('history.authorized') });
      })
      .catch((error: unknown) => failed(error, t('history.grantFailed')));
  };
  const dismiss = (grant: HistoryGrant) => {
    setDismissing(grant.grantId);
    historyKeys.dismissGrant(backendId, grant.grantId)
      .catch((error: unknown) => failed(error, t('history.actionFailed')))
      .finally(() => setDismissing(null));
  };

  return (
    <Card className="gap-3">
        <Text className="font-semibold">{t('history.pendingGrants')}</Text>
        {grants.map((grant, index) => {
          const run = runs[grantRunKey(backendId, grant.grantId)];
          const running = Boolean(run?.running);
          return (
            <Fragment key={grant.grantId}>
              {index > 0 ? <Divider /> : null}
              <View className="gap-2">
                <Text>{t('history.grantFrom', { device: deviceName(grant), time: requestedAt(grant) })}</Text>
                {run ? (
                  <View className="flex-row items-center gap-2">
                    {running ? <Spinner size="small" accessibilityLabel={t('history.authorizing')} /> : null}
                    <Text size="sm" className="flex-1 text-muted-foreground">
                      {run.error ?? t('history.progress', { processed: run.progress.processed, added: run.progress.added, skipped: run.progress.skipped })}
                    </Text>
                  </View>
                ) : null}
                <View className="flex-row gap-2">
                  {running ? (
                    <Button size="sm" variant="secondary" onPress={() => historyKeys.pauseGrant(backendId, grant.grantId)}><ButtonText>{t('history.pause')}</ButtonText></Button>
                  ) : (
                    <Button
                      size="sm"
                      isDisabled={disabled || dismissing === grant.grantId}
                      // A paused run was confirmed already: it resumes directly.
                      onPress={() => (run?.progress.cursor ? authorize(grant) : setConfirming(grant))}
                    >
                      <ButtonText>{run?.progress.cursor ? t('history.resume') : t('history.authorize')}</ButtonText>
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" isDisabled={disabled || running || dismissing === grant.grantId} onPress={() => dismiss(grant)}>
                    <ButtonText>{t('history.dismiss')}</ButtonText>
                  </Button>
                </View>
              </View>
            </Fragment>
          );
        })}
      <Dialog
        isOpen={confirming !== null}
        onClose={() => setConfirming(null)}
        title={t('history.authorizeConfirmTitle', { device: confirming ? deviceName(confirming) : '' })}
        description={t('history.authorizeConfirmBody')}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirming(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button
              size="sm"
              onPress={() => {
                if (confirming) authorize(confirming);
                setConfirming(null);
              }}
            >
              <ButtonText>{t('history.authorize')}</ButtonText>
            </Button>
          </>
        }
      />
    </Card>
  );
}
