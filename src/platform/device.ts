import * as Device from 'expo-device';
import { Platform } from 'react-native';

/** The name pairing proposes: "TodeX Mobile (Pixel 9)"; the user can edit it. */
export function defaultDeviceName(): string {
  const model = Device.modelName ?? (Platform.OS === 'ios' ? 'iOS' : 'Android');
  return `TodeX Mobile (${model})`;
}
