import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { ApprovalCommands, approvalCommands } from '../../../components/backends/approval-commands';
import { Field } from '../../../components/field';
import { Notice } from '../../../components/notice';
import { ProgressRing } from '../../../components/progress-ring';
import { Button, ButtonText } from '../../../components/ui/button';
import { Card } from '../../../components/ui/card';
import { Heading } from '../../../components/ui/heading';
import { Input, InputField } from '../../../components/ui/input';
import { Spinner } from '../../../components/ui/spinner';
import { Text } from '../../../components/ui/text';
import { useT } from '../../../i18n';
import { defaultDeviceName } from '../../../platform/device';
import { backends } from '../../../session/backends';
import { PairingFlow, type PairingState } from '../../../session/pairingFlow';
import { useStore } from '../../../session/store';
import { useBackend } from '../../../session/useBackends';

const IDLE: PairingState = { phase: 'idle', verificationCode: '', transportFingerprint: '', remainingSeconds: 0, totalSeconds: 0, deployment: 'host', error: '' };

/** Device pairing: request, compare the code on the backend, approve there, done. */
export default function PairScreen() {
  const t = useT();
  const { id } = useLocalSearchParams<{ id: string }>();
  const profile = useBackend(id);
  const [deviceName, setDeviceName] = useState(defaultDeviceName);
  const [flow, setFlow] = useState<PairingFlow | null>(null);
  const state = useStore(flow?.state ?? idleStore, (value) => value);

  // Leaving the screen withdraws an open request.
  useEffect(() => () => flow?.dispose(), [flow]);

  if (!profile) return <Redirect href="/" />;

  const start = () => {
    flow?.dispose();
    const next = new PairingFlow(profile, deviceName, (credentials) => backends.applyPairing(profile.id, credentials));
    setFlow(next);
    void next.start();
  };

  const busy = state.phase === 'requesting' || state.phase === 'pending';
  const outcome: Partial<Record<PairingState['phase'], { status: 'success' | 'danger' | 'warning'; text: string }>> = {
    approved: { status: 'success', text: t('pair.approved') },
    rejected: { status: 'danger', text: t('pair.rejected') },
    expired: { status: 'warning', text: t('pair.expired') },
    cancelled: { status: 'warning', text: t('pair.cancelled') },
    error: { status: 'danger', text: state.error },
  };
  const result = outcome[state.phase];

  return (
    <>
      <Stack.Screen options={{ title: t('pair.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <View className="gap-1">
          <Heading size="lg">{profile.name}</Heading>
          <Text variant="body-2" className="text-text-secondary">{profile.serverUrl}</Text>
        </View>

        {!busy && state.phase !== 'approved' ? (
          <>
            <Field label={t('pair.deviceName')} hint={t('pair.hint')}>
              <Input>
                <InputField value={deviceName} onChangeText={setDeviceName} accessibilityLabel={t('pair.deviceName')} maxLength={80} />
              </Input>
            </Field>
          </>
        ) : null}

        {state.phase === 'requesting' ? (
          <View className="flex-row items-center gap-3">
            <Spinner size="small" />
            <Text>{t('pair.requesting')}</Text>
          </View>
        ) : null}

        {state.phase === 'pending' ? (
          <Card className="gap-4">
            <View className="flex-row items-center justify-between gap-4">
              <View className="flex-1 gap-1">
                <Text variant="body-2" className="text-text-secondary">{t('pair.code')}</Text>
                <Heading size="2xl" selectable className="tracking-widest">{state.verificationCode}</Heading>
              </View>
              <ProgressRing
                value={state.remainingSeconds / (state.totalSeconds || 1)}
                size={56}
                strokeWidth={4}
                tone={state.remainingSeconds < 60 ? 'warning' : 'primary'}
                accessibilityLabel={t('pair.remaining', { seconds: state.remainingSeconds })}
              >
                <Text variant="body-2" weight="semibold">{String(state.remainingSeconds)}</Text>
              </ProgressRing>
            </View>
            <View className="gap-1">
              <Text variant="body-2" className="text-text-secondary">{t('pair.codeFingerprint')}</Text>
              <Text variant="body-2" className="font-mono" selectable>{state.transportFingerprint}</Text>
            </View>
            <View className="flex-row items-center gap-2">
              <Spinner size="small" />
              <Text variant="body-2">{t('pair.waiting')}</Text>
            </View>
            {state.deployment === 'container' ? (
              <View className="gap-2">
                <Text weight="semibold">{t('pair.containerTitle')}</Text>
                <Text variant="body-2" className="text-text-secondary">{t('pair.containerHint')}</Text>
                <ApprovalCommands commands={approvalCommands('container', state.verificationCode)} />
                <Text variant="body-2" className="text-text-secondary">{t('pair.containerNameHint')}</Text>
              </View>
            ) : (
              <View className="gap-2">
                <Text variant="body-2" className="text-text-secondary">{t('pair.hint')}</Text>
                <Text variant="body-2" className="text-text-secondary">{t('pair.headlessHint')}</Text>
                <ApprovalCommands commands={approvalCommands('host', state.verificationCode)} />
              </View>
            )}
          </Card>
        ) : null}

        {result ? <Notice status={result.status} description={result.text} /> : null}

        {state.phase === 'approved' ? (
          <Button onPress={() => router.dismissTo('/')}><ButtonText>{t('pair.done')}</ButtonText></Button>
        ) : busy ? (
          <Button variant="outline" onPress={() => flow?.cancel()}><ButtonText>{t('pair.cancel')}</ButtonText></Button>
        ) : (
          <Button onPress={start} isDisabled={!deviceName.trim()}><ButtonText>{state.phase === 'idle' ? t('pair.request') : t('pair.reapply')}</ButtonText></Button>
        )}
      </ScrollView>
    </>
  );
}

const idleStore = { get: () => IDLE, set: () => undefined, subscribe: () => () => undefined };
