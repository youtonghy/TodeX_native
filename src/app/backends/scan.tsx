import { parsePairingAddress } from '@todex/protocol/transportCrypto';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, ButtonText } from '../../components/ui/button';
import { Text } from '../../components/ui/text';
import { useT } from '../../i18n';

/** Reads a backend's pairing QR code (only its address; no key is ever taken from a code). */
export default function ScanScreen() {
  const t = useT();
  const [permission, requestPermission] = useCameraPermissions();
  const [error, setError] = useState('');
  const handled = useRef(false);

  if (!permission) return <View className="flex-1 bg-background-full" />;
  if (!permission.granted) {
    return (
      <View className="flex-1 justify-center gap-4 bg-background-full p-6">
        <Text>{t('scan.permission')}</Text>
        <Button onPress={() => { void requestPermission(); }}><ButtonText>{t('scan.grant')}</ButtonText></Button>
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
          let url: string;
          try {
            url = parsePairingAddress(data);
          } catch {
            setError(t('scan.invalid'));
            return;
          }
          handled.current = true;
          router.dismissTo({ pathname: '/backends/add', params: { url } });
        }}
      />
      {error ? (
        <View className="absolute inset-x-4 bottom-10 rounded-xl bg-background-full/90 p-4">
          <Text>{error}</Text>
        </View>
      ) : null}
    </View>
  );
}
