import { getLocales } from 'expo-localization';

// Same set as TodeX_desktop's `i18n/locales.ts`.
export const SUPPORTED_LOCALES = ['en', 'zh-CN', 'ja', 'ko'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

/** Native-language labels shown in the language picker; never translated (the desktop's `LOCALE_LABELS`). */
export const LOCALE_LABELS: Record<Locale, string> = { en: 'English', 'zh-CN': '简体中文', ja: '日本語', ko: '한국어' };

/** Maps a BCP 47 tag to a supported locale: any Chinese tag reads Simplified Chinese, unknown languages English. */
export function matchLocale(tag: string | null | undefined): Locale {
  switch ((tag ?? '').trim().toLowerCase().split(/[-_]/)[0]) {
    case 'zh': return 'zh-CN';
    case 'ja': return 'ja';
    case 'ko': return 'ko';
    default: return DEFAULT_LOCALE;
  }
}

/** The first system language, as a supported locale. */
export function detectLocale(): Locale {
  return matchLocale(getLocales()[0]?.languageTag);
}
