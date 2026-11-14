import type { HistoryRecipient, HistoryRevokedDevice, HistoryRewrapProgress } from '@todex/protocol/historyEncryption';
import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { SettingsSection } from '../../../components/settings/section';
import { Tag } from '../../../components/tag';
import { PendingGrants } from '../../../components/history/pending-grants';
import { Notice } from '../../../components/notice';
import { Button, ButtonText } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { Checkbox, CheckboxIcon, CheckboxIndicator, CheckboxLabel } from '../../../components/ui/checkbox';
import { Spinner } from '../../../components/ui/spinner';
import { Text } from '../../../components/ui/text';
import { Textarea, TextareaInput } from '../../../components/ui/textarea';
import { RecoveryQrCode } from '../../../components/history/recovery-qr';
import { useT } from '../../../i18n';
import { historyKeys } from '../../../session';
import { grantPending, recoveryMissing, type RecoveryKeyDraft } from '../../../session/historyKeys';
import { useBackend } from '../../../session/useBackends';
import { useGrantWatch, useHistoryView, useLinkStatus } from '../../../session/useLinks';

type Confirm = { kind: 'revoke'; recipient: HistoryRecipient } | { kind: 'restore'; device: HistoryRevokedDevice } | null;

/** History encryption for one backend: recovery key, access to older history, recipients and revoked devices (the desktop's `HistoryEncryptionPanel`). */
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
  const [confirm, setConfirm] = useState<Confirm>(null);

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
  // A revoked device can only read the state until another device restores it.
  const locked = busy || view.accessRevoked || !open;
  const recipientLabel = (item: HistoryRecipient) => item.kind === 'recovery' ? t('history.recipientRecovery')
    : item.rid === view.localRid ? t('history.recipientThisDevice')
    : t('history.recipientDevice', { device: item.deviceId ?? item.rid.slice(0, 8) });
  const ownDeviceId = view.state?.recipients.find((item) => item.rid === view.localRid)?.deviceId;
  const deviceLabel = (device: HistoryRevokedDevice) => device.deviceId === ownDeviceId ? t('history.recipientThisDevice')
    : t('history.recipientDevice', { device: device.deviceId });
  const autoStart = setup === 'recovery' && missing && !draft;

  return (
    <>
      <Stack.Screen options={{ title: t('history.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <Text variant="body-2" className="text-text-secondary">{t('history.hint')}</Text>

        {!open ? (
          <Notice status="warning" description={t('history.connectFirst')} />
        ) : view.status === 'loading' || view.status === 'idle' ? (
          <View className="flex-row items-center gap-3">
            <Spinner size="small" />
            <Text>{t('history.loading')}</Text>
          </View>
        ) : view.status === 'unavailable' ? (
          <Notice status="danger" description={view.error ?? t('history.unavailable')}>
            <View className="flex-row">
              <Button size="sm" variant="secondary" onPress={() => { void historyKeys.refresh(id, true); }}><ButtonText>{t('history.retry')}</ButtonText></Button>
            </View>
          </Notice>
        ) : null}

        {view.accessRevoked ? <Notice status="danger" description={t('history.accessRevoked')} /> : null}
        {view.keyError ? <Notice status="danger" description={view.keyError} /> : null}

        {message ? <Notice status={message.status} description={message.text} /> : null}

        {view.status === 'ready' && !view.accessRevoked ? (
          <>
            {missing || draft ? (
              <Card className="gap-3">
                <Text weight="semibold">{draft ? t('history.recoveryTitle') : t('history.recipientRecovery')}</Text>
                {draft ? (
                  <>
                    <Text variant="body-2" className="text-text-secondary">{t('history.recoveryHint')}</Text>
                    <View className="flex-row flex-wrap gap-2">
                      {draft.words.map((word, index) => (
                        <View key={`${index}-${word}`} className="w-[30%] flex-row items-baseline gap-1 rounded-md bg-background-secondary-default px-2 py-1.5">
                          <Text variant="caption-1" className="text-text-secondary">{index + 1}</Text>
                          <Text variant="body-2" weight="medium" selectable>{word}</Text>
                        </View>
                      ))}
                    </View>
                    <RecoveryQrCode payload={draft.qrPayload} label={t('history.recoveryQr')} />
                    <Checkbox value="saved" isChecked={saved} onChange={setSaved} className="items-start">
                      <CheckboxIndicator className="mt-0.5">
                        <CheckboxIcon />
                      </CheckboxIndicator>
                      <CheckboxLabel className="flex-1">{t('history.recoverySavedConfirm')}</CheckboxLabel>
                    </Checkbox>
                    <Button
                      isDisabled={!saved || busy}
                      onPress={() => {
                        // The upload gets its own copy (zeroed there); clearing the draft zeroes this one.
                        const confirmed = { ...draft, seed: draft.seed.slice() };
                        setDraft(null);
                        void run(() => historyKeys.confirmRecoveryKey(id, confirmed), t('history.recoverySaved'));
                      }}
                    >
                      <ButtonText>{t('history.confirmRecovery')}</ButtonText>
                    </Button>
                  </>
                ) : (
                  <>
                    <Text variant="body-2" className="text-text-secondary">{t('history.recoveryMissing')}</Text>
                    <Button onPress={startRecovery} variant={autoStart ? 'default' : 'secondary'}><ButtonText>{t('history.createRecovery')}</ButtonText></Button>
                  </>
                )}
              </Card>
            ) : null}

            <PendingGrants backendId={id} disabled={!open} onResult={setMessage} />

            <Card className="gap-3">
              <Text weight="semibold">{t('history.unlockTitle')}</Text>
              <Text variant="body-2" className="text-text-secondary">{t('history.unlockBody')}</Text>
              <Button
                variant="secondary"
                isDisabled={busy || grantPending(view)}
                onPress={() => { void run(() => historyKeys.requestGrant(id), t('history.requested')); }}
              >
                <ButtonText>{grantPending(view) ? t('history.requestPending') : t('history.requestAccess')}</ButtonText>
              </Button>
              <Field label={t('history.importRecovery')}>
                <Textarea>
                  <TextareaInput
                    value={recoveryInput}
                    onChangeText={setRecoveryInput}
                    accessibilityLabel={t('history.importRecovery')}
                    placeholder={t('history.importPlaceholder')}
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={false}
                    numberOfLines={4}
                  />
                </Textarea>
              </Field>
              {progress ? <Text variant="body-2" className="text-text-secondary">{t('history.progress', { processed: progress.processed, added: progress.added, skipped: progress.skipped })}</Text> : null}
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
                <ButtonText>{t('history.importAction')}</ButtonText>
              </Button>
            </Card>
          </>
        ) : null}

        {view.status === 'ready' && view.state ? (
          <>
            <SettingsSection title={t('history.recipients')}>
              {view.state.recipients.length ? (
                <ListGroup>
                  {view.state.recipients.map((item) => (
                    <ListGroupItem
                      key={item.rid}
                      title={recipientLabel(item)}
                      titleClassName={item.revokedAt ? 'text-text-secondary line-through' : undefined}
                      suffix={item.revokedAt ? <Tag>{t('history.revoked')}</Tag>
                        : item.rid !== view.localRid ? (
                          <Button size="sm" variant="secondary" isDisabled={locked} onPress={() => setConfirm({ kind: 'revoke', recipient: item })}>
                            <ButtonText>{t('history.revoke')}</ButtonText>
                          </Button>
                        ) : null}
                    />
                  ))}
                </ListGroup>
              ) : <Text variant="body-2" className="px-1 text-text-secondary">{t('history.noRecipients')}</Text>}
            </SettingsSection>

            {view.state.revokedDevices.length ? (
              <SettingsSection title={t('history.revokedDevices')}>
                <ListGroup>
                  {view.state.revokedDevices.map((device) => (
                    <ListGroupItem
                      key={device.deviceId}
                      title={t('history.revokedDevice', { device: deviceLabel(device), time: device.revokedAt })}
                      // Only a device that still has access restores another.
                      suffix={view.accessRevoked ? null : (
                        <Button size="sm" variant="secondary" isDisabled={locked} onPress={() => setConfirm({ kind: 'restore', device })}>
                          <ButtonText>{t('history.restore')}</ButtonText>
                        </Button>
                      )}
                    />
                  ))}
                </ListGroup>
              </SettingsSection>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      <Dialog
        isOpen={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm?.kind === 'restore' ? t('history.restoreTitle') : t('history.revokeTitle')}
        description={confirm?.kind === 'restore' ? t('history.restoreBody', { name: deviceLabel(confirm.device) })
          : confirm?.kind === 'revoke' ? t(confirm.recipient.kind === 'recovery' ? 'history.revokeRecoveryBody' : 'history.revokeBody', { name: recipientLabel(confirm.recipient) })
          : undefined}
        actions={
          <>
            <Button variant="ghost" size="sm" onPress={() => setConfirm(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button
              variant={confirm?.kind === 'restore' ? 'default' : 'destructive'}
              size="sm"
              isDisabled={busy}
              onPress={() => {
                const current = confirm;
                setConfirm(null);
                if (current?.kind === 'restore') void run(() => historyKeys.restoreDevice(id, current.device.deviceId), t('history.restored'));
                else if (current?.kind === 'revoke') void run(() => historyKeys.revokeRecipient(id, current.recipient.rid), t('history.revoked'));
              }}
            >
              <ButtonText>{confirm?.kind === 'restore' ? t('history.restore') : t('history.revoke')}</ButtonText>
            </Button>
          </>
        }
      />
    </>
  );
}
