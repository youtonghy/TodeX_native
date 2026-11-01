import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { Alert, Button, Card, Description, Input, Label, Spinner, TextField, Typography } from 'heroui-native';
import { ProgressCircle } from 'heroui-native-pro/progress-circle';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { ApprovalCommands, approvalCommands } from '../../../components/backends/approval-commands';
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
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-5 p-4" keyboardShouldPersistTaps="handled">
        <View className="gap-1">
          <Typography.Heading type="h4">{profile.name}</Typography.Heading>
          <Typography.Paragraph type="body-sm" color="muted">{profile.serverUrl}</Typography.Paragraph>
        </View>

        {!busy && state.phase !== 'approved' ? (
          <>
            <TextField>
              <Label>{t('pair.deviceName')}</Label>
              <Input value={deviceName} onChangeText={setDeviceName} maxLength={80} />
            </TextField>
            <Description>{t('pair.hint')}</Description>
          </>
        ) : null}

        {state.phase === 'requesting' ? (
          <View className="flex-row items-center gap-3">
            <Spinner size="sm" />
            <Typography.Paragraph>{t('pair.requesting')}</Typography.Paragraph>
          </View>
        ) : null}

        {state.phase === 'pending' ? (
          <Card>
            <Card.Body className="gap-4">
              <View className="flex-row items-center justify-between gap-4">
                <View className="flex-1 gap-1">
                  <Card.Description>{t('pair.code')}</Card.Description>
                  <Typography.Heading type="h2" selectable className="tracking-widest">{state.verificationCode}</Typography.Heading>
                </View>
                <ProgressCircle
                  value={state.remainingSeconds}
                  maxValue={state.totalSeconds || 1}
                  size={56}
                  color={state.remainingSeconds < 60 ? 'warning' : 'accent'}
                  accessibilityLabel={t('pair.remaining', { seconds: state.remainingSeconds })}
                >
                  <ProgressCircle.Indicator />
                  <ProgressCircle.ValueLabel>{String(state.remainingSeconds)}</ProgressCircle.ValueLabel>
                </ProgressCircle>
              </View>
              <View className="gap-1">
                <Card.Description>{t('pair.codeFingerprint')}</Card.Description>
                <Typography.Code selectable>{state.transportFingerprint}</Typography.Code>
              </View>
              <View className="flex-row items-center gap-2">
                <Spinner size="sm" />
                <Typography.Paragraph type="body-sm">{t('pair.waiting')}</Typography.Paragraph>
              </View>
              {state.deployment === 'container' ? (
                <View className="gap-2">
                  <Card.Title>{t('pair.containerTitle')}</Card.Title>
                  <Card.Description>{t('pair.containerHint')}</Card.Description>
                  <ApprovalCommands commands={approvalCommands('container', state.verificationCode)} />
                  <Card.Description>{t('pair.containerNameHint')}</Card.Description>
                </View>
              ) : (
                <View className="gap-2">
                  <Card.Description>{t('pair.hint')}</Card.Description>
                  <Card.Description>{t('pair.headlessHint')}</Card.Description>
                  <ApprovalCommands commands={approvalCommands('host', state.verificationCode)} />
                </View>
              )}
            </Card.Body>
          </Card>
        ) : null}

        {result ? (
          <Alert status={result.status}>
            <Alert.Indicator />
            <Alert.Content>
              <Alert.Description>{result.text}</Alert.Description>
            </Alert.Content>
          </Alert>
        ) : null}

        {state.phase === 'approved' ? (
          <Button onPress={() => router.dismissTo('/')}>{t('pair.done')}</Button>
        ) : busy ? (
          <Button variant="tertiary" onPress={() => flow?.cancel()}>{t('pair.cancel')}</Button>
        ) : (
          <Button onPress={start} isDisabled={!deviceName.trim()}>{state.phase === 'idle' ? t('pair.request') : t('pair.reapply')}</Button>
        )}
      </ScrollView>
    </>
  );
}

const idleStore = { get: () => IDLE, set: () => undefined, subscribe: () => () => undefined };
