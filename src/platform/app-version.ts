import Constants from 'expo-constants';

/** The app's own version (`version` in app.json). */
export function appVersion(): string {
  return Constants.expoConfig?.version ?? '';
}

/**
 * The TodeX release this build belongs to, compared with each backend's
 * version as the desktop compares its `__TODEX_BUILD_VERSION__`: set by a
 * release build as `extra.todexBuildVersion` in the app config. Unset (a
 * development build) never reports a mismatch.
 */
export function todexBuildVersion(): string {
  const value: unknown = Constants.expoConfig?.extra?.todexBuildVersion;
  return typeof value === 'string' ? value : '';
}
