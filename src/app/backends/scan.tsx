import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, StyleSheet, View } from 'react-native';
import { useT } from '../../i18n';
import { readScannedCode, returnsToOrigin, type ScanOrigin } from '../../session/scannedCode';
import { Button } from '../../components/beui/beui/components/button';
import { Text } from '../../components/text';

/** Reads a backend's pairing QR code or a group invite (addresses only; no key
 * is ever taken from a code) and hands it to the screen that uses it. */
export default function ScanScreen() {
  const t = useT();
  const { from } = useLocalSearchParams<{ from?: ScanOrigin }>();
  const origin: ScanOrigin = from === 'mesh' ? 'mesh' : 'backend';
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const [error, setError] = useState('');
  // Only a request's answer says whether the system would still show its
  // prompt: on Android a status check reports the "blocked" flag Expo stored
  // at the last denial, even after the user switched the camera to "Ask every
  // time" or a one-time grant ran out. So the screen asks on every visit and
  // offers the system settings only when a request came back blocked.
  const [blocked, setBlocked] = useState(false);
  const asked = useRef(false);
  const fromSettings = useRef(false);
  const handled = useRef(false);

  const ask = useCallback(() => {
    asked.current = true;
    requestPermission()
      .then((answer) => setBlocked(!answer.granted && !answer.canAskAgain))
      .catch(() => setError(t('scan.settingsFailed')));
  }, [requestPermission, t]);

  useEffect(() => {
    if (permission && !permission.granted && !asked.current) ask();
  }, [permission, ask]);

  useEffect(() => {
    // Back from the system settings, or after the system took a one-time grant
    // back in the background: read the status again, and ask again when the
    // user just changed it in the settings. The prompt itself also passes
    // through the background on Android, so a plain return only re-reads.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      if (fromSettings.current) {
        fromSettings.current = false;
        ask();
        return;
      }
      getPermission().catch(() => setError(t('scan.settingsFailed')));
    });
    return () => subscription.remove();
  }, [ask, getPermission, t]);

  if (!permission) return <View className="flex-1 bg-background" />;
  if (!permission.granted) {
    return (
      <View className="flex-1 justify-center gap-4 bg-background p-6">
        <Text>{t(blocked ? 'scan.permissionBlocked' : 'scan.permission')}</Text>
        <Button
          onPress={() => {
            if (blocked) {
              fromSettings.current = true;
              Linking.openSettings().catch(() => {
                fromSettings.current = false;
                setError(t('scan.settingsFailed'));
              });
              return;
            }
            ask();
          }}
        >
          {t(blocked ? 'scan.openSettings' : 'scan.grant')}
        </Button>
        {error ? <Text className="text-destructive">{error}</Text> : null}
      </View>
    );
  }

  return (
    <View className="flex-1 bg-black">
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={({ data }) => {
          if (handled.current) return;
          const code = readScannedCode(data);
          if (!code) {
            setError(t('scan.invalid'));
            return;
          }
          handled.current = true;
          // Back to the screen that opened the scanner, or, for the other kind
          // of code, that kind's screen in the scanner's place.
          const back = returnsToOrigin(code, origin);
          if (code.kind === 'meshInvite') {
            const href = { pathname: code.target, params: { invite: code.invite } };
            if (back) router.dismissTo(href);
            else router.replace(href);
          } else {
            const href = { pathname: code.target, params: { url: code.url } };
            if (back) router.dismissTo(href);
            else router.replace(href);
          }
        }}
      />
      {error ? (
        <View className="absolute inset-x-4 bottom-10 rounded-xl bg-background/90 p-4">
          <Text>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}
