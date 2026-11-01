import type { HistoryRewrapProgress } from '@todex/protocol/historyEncryption';
import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { Alert, Button, Card, Checkbox, ControlField, Description, Label, Spinner, TextArea, TextField, Typography } from 'heroui-native';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { PendingGrants } from '../../../components/history/pending-grants';
import { RecoveryQrCode } from '../../../components/history/recovery-qr';
import { useT } from '../../../i18n';
import { historyKeys } from '../../../session';
import { grantPending, recoveryMissing, type RecoveryKeyDraft } from '../../../session/historyKeys';
import { useBackend } from '../../../session/useBackends';
import { useGrantWatch, useHistoryView, useLinkStatus } from '../../../session/useLinks';

/** History encryption for one backend: recovery key, access to older history. */
export default function HistoryScreen() {
  const t = useT();
  const { id, setup } = useLocalSearchParams<{ id: string; setup?: string }>();
  const profile = useBackend(id);
  const link = useLinkStatus(id);
  const view = useHistoryView(id);
  useGrantWatch(id);
  const [draft, setDraft] = useState<RecoveryKeyDraft | null>(null);
  const [saved, setSaved] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [progress, setProgress] = useState<HistoryRewrapProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ status: 'success' | 'danger'; text: string } | null>(null);

  // Leaving the screen with an unsaved draft zeroes its seed.
  useEffect(() => () => { draft?.seed.fill(0); }, [draft]);

  if (!profile) return <Redirect href="/" />;
  const open = link.phase === 'open';
  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({ status: 'success', text: success });
    } catch (error) {
      setMessage({ status: 'danger', text: error instanceof Error ? error.message : t('history.actionFailed') });
    } finally {
      setBusy(false);
    }
  };
  const startRecovery = () => {
    draft?.seed.fill(0);
    setSaved(false);
    setDraft(historyKeys.createRecoveryDraft());
  };
  const missing = recoveryMissing(view);
  const autoStart = setup === 'recovery' && missing && !draft;

  return (
    <>
      <Stack.Screen options={{ title: t('history.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <Description>{t('history.hint')}</Description>

        {!open ? (
          <Alert status="warning">
            <Alert.Indicator />
            <Alert.Content><Alert.Description>{t('history.connectFirst')}</Alert.Description></Alert.Content>
          </Alert>
        ) : view.status === 'loading' || view.status === 'idle' ? (
          <View className="flex-row items-center gap-3">
            <Spinner size="sm" />
            <Typography.Paragraph>{t('history.loading')}</Typography.Paragraph>
          </View>
        ) : view.status === 'unavailable' ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content><Alert.Description>{view.error ?? t('history.unavailable')}</Alert.Description></Alert.Content>
            <Button size="sm" variant="secondary" onPress={() => { void historyKeys.refresh(id, true); }}>{t('history.retry')}</Button>
          </Alert>
        ) : null}

        {view.accessRevoked ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content><Alert.Description>{t('history.accessRevoked')}</Alert.Description></Alert.Content>
          </Alert>
        ) : null}
        {view.keyError ? (
          <Alert status="danger">
            <Alert.Indicator />
            <Alert.Content><Alert.Description>{view.keyError}</Alert.Description></Alert.Content>
          </Alert>
        ) : null}

        {message ? (
          <Alert status={message.status}>
            <Alert.Indicator />
            <Alert.Content><Alert.Description>{message.text}</Alert.Description></Alert.Content>
          </Alert>
        ) : null}

        {view.status === 'ready' && !view.accessRevoked ? (
          <>
            {missing || draft ? (
              <Card>
                <Card.Body className="gap-3">
                  <Card.Title>{draft ? t('history.recoveryTitle') : t('history.recipientRecovery')}</Card.Title>
                  {draft ? (
                    <>
                      <Card.Description>{t('history.recoveryHint')}</Card.Description>
                      <View className="flex-row flex-wrap gap-2">
                        {draft.words.map((word, index) => (
                          <View key={`${index}-${word}`} className="w-[30%] flex-row gap-1 rounded-md bg-surface-secondary px-2 py-1.5">
                            <Typography.Paragraph type="body-xs" color="muted">{index + 1}</Typography.Paragraph>
                            <Typography.Paragraph type="body-sm" weight="medium" selectable>{word}</Typography.Paragraph>
                          </View>
                        ))}
                      </View>
                      <RecoveryQrCode payload={draft.qrPayload} label={t('history.recoveryQr')} />
                      <ControlField isSelected={saved} onSelectedChange={setSaved}>
                        <ControlField.Indicator>
                          <Checkbox />
                        </ControlField.Indicator>
                        <Label className="flex-1">{t('history.recoverySavedConfirm')}</Label>
                      </ControlField>
                      <Button
                        isDisabled={!saved || busy}
                        onPress={() => {
                          // The upload gets its own copy (zeroed there); clearing the draft zeroes this one.
                          const confirmed = { ...draft, seed: draft.seed.slice() };
                          setDraft(null);
                          void run(() => historyKeys.confirmRecoveryKey(id, confirmed), t('history.recoverySaved'));
                        }}
                      >
                        {t('history.confirmRecovery')}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Card.Description>{t('history.recoveryMissing')}</Card.Description>
                      <Button onPress={startRecovery} variant={autoStart ? 'primary' : 'secondary'}>{t('history.createRecovery')}</Button>
                    </>
                  )}
                </Card.Body>
              </Card>
            ) : null}

            <PendingGrants backendId={id} disabled={!open} onResult={setMessage} />

            <Card>
              <Card.Body className="gap-3">
                <Card.Title>{t('history.unlockTitle')}</Card.Title>
                <Card.Description>{t('history.unlockBody')}</Card.Description>
                <Button
                  variant="secondary"
                  isDisabled={busy || grantPending(view)}
                  onPress={() => { void run(() => historyKeys.requestGrant(id), t('history.requested')); }}
                >
                  {grantPending(view) ? t('history.requestPending') : t('history.requestAccess')}
                </Button>
                <TextField>
                  <Label>{t('history.importRecovery')}</Label>
                  <TextArea
                    value={recoveryInput}
                    onChangeText={setRecoveryInput}
                    placeholder={t('history.importPlaceholder')}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={false}
                    numberOfLines={4}
                  />
                </TextField>
                {progress ? <Description>{t('history.progress', { processed: progress.processed, added: progress.added, skipped: progress.skipped })}</Description> : null}
                <Button
                  isDisabled={busy || !recoveryInput.trim()}
                  onPress={() => {
                    const input = recoveryInput;
                    void run(async () => {
                      setProgress({ processed: 0, added: 0, skipped: 0 });
                      await historyKeys.importRecoveryKey(id, input, setProgress);
                      setRecoveryInput('');
                    }, t('history.imported'));
                  }}
                >
                  {t('history.importAction')}
                </Button>
              </Card.Body>
            </Card>
          </>
        ) : null}
      </ScrollView>
    </>
  );
}
