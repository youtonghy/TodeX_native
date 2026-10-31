import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

/** Non-secret app data (profiles without keys, preferences), as JSON. */
export type KeyValueStore = {
  getJson: (key: string) => Promise<unknown>;
  setJson: (key: string, value: unknown) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

/** Device secrets: the per-backend Ed25519 seed and history keys. */
export type SecretStore = {
  get: (key: string) => Promise<string | null>;
  set: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
};

const PREFIX = 'todex.native.';

export const keyValueStore: KeyValueStore = {
  async getJson(key) {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      // A corrupt entry reads as missing rather than breaking start-up.
      return null;
    }
  },
  setJson: (key, value) => AsyncStorage.setItem(PREFIX + key, JSON.stringify(value)),
  remove: (key) => AsyncStorage.removeItem(PREFIX + key),
};

// Device keys stay on this device: not in backups, not migrated to a new
// phone (which pairs as a new device instead).
const SECRET_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export const secretStore: SecretStore = {
  get: (key) => SecureStore.getItemAsync(key, SECRET_OPTIONS),
  set: (key, value) => SecureStore.setItemAsync(key, value, SECRET_OPTIONS),
  remove: (key) => SecureStore.deleteItemAsync(key, SECRET_OPTIONS),
};
