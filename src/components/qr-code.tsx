import { encodeQrCode } from '@todex/protocol/qrCode';
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

const QUIET_ZONE = 4;

/** A QR code drawn on the device (recovery key, group invite); black on white
 * in both themes so it stays scannable. */
export function QrCode({ text, label, size = 176 }: { text: string; label: string; size?: number }) {
  const { path, modules } = useMemo(() => {
    const qr = encodeQrCode(text);
    const d = qr.modules.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x + QUIET_ZONE} ${y + QUIET_ZONE}h1v1h-1z`] : []))).join('');
    return { path: d, modules: qr.size + QUIET_ZONE * 2 };
  }, [text]);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} className="self-center overflow-hidden rounded-md bg-white">
      <Svg width={size} height={size} viewBox={`0 0 ${modules} ${modules}`}>
        <Path d={path} fill="#000" />
      </Svg>
    </View>
  );
}
