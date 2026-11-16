import { CameraView, useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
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
  const [permission, requestPermission] = useCameraPermissions();
  const [error, setError] = useState('');
  const handled = useRef(false);

  if (!permission) return <View className="flex-1 bg-background" />;
  if (!permission.granted) {
    return (
      <View className="flex-1 justify-center gap-4 bg-background p-6">
        <Text>{t('scan.permission')}</Text>
        <Button onPress={() => { void requestPermission(); }}>{t('scan.grant')}</Button>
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
