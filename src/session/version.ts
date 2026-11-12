/** An unset or development build version (the desktop's `isDevVersion`). */
export function isDevVersion(version: string | null | undefined): boolean {
  const normalized = (version ?? '').trim().toLowerCase();
  return normalized === '' || /^(?:dev[-.]?)?0\.0\.0$/.test(normalized);
}

/**
 * The app and a backend run different TodeX releases (the desktop's
 * `isVersionMismatch`); never with a development build on either side.
 */
export function isVersionMismatch(appVersion: string | null | undefined, backendVersion: string | null | undefined): boolean {
  if (isDevVersion(appVersion) || isDevVersion(backendVersion)) return false;
  const normalize = (value: string) => value.trim().replace(/^v/i, '');
  return normalize(appVersion ?? '') !== normalize(backendVersion ?? '');
}
