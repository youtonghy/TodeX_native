import { getLocales } from 'expo-localization';

export const SUPPORTED_LOCALES = ['en', 'zh-CN'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Maps a BCP 47 tag to a supported locale: any Chinese tag reads Simplified Chinese, everything else English. */
export function matchLocale(tag: string | null | undefined): Locale {
  return (tag ?? '').toLowerCase().startsWith('zh') ? 'zh-CN' : DEFAULT_LOCALE;
}

/** The first system language, as a supported locale. */
export function detectLocale(): Locale {
  return matchLocale(getLocales()[0]?.languageTag);
}
