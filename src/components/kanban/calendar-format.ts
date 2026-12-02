import type { Locale } from '../../i18n';

/**
 * Month titles and weekday names for the plan's month calendar, formatted by
 * hand: Hermes' `Intl` support varies by platform and build, and the four
 * locales the app ships need only these.
 */

const EN_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Monday first. */
const WEEKDAYS: Record<Locale, readonly string[]> = {
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  'zh-CN': ['一', '二', '三', '四', '五', '六', '日'],
  ja: ['月', '火', '水', '木', '金', '土', '日'],
  ko: ['월', '화', '수', '목', '금', '토', '일'],
};

/** "December 2026", "2026年12月", "2026년 12월"; `month` is 0-based. */
export function monthTitle(year: number, month: number, locale: Locale): string {
  if (locale === 'en') return `${EN_MONTHS[month] ?? ''} ${year}`;
  if (locale === 'ko') return `${year}년 ${month + 1}월`;
  return `${year}年${month + 1}月`;
}

/** Short weekday names, Monday first. */
export function weekdayNames(locale: Locale): readonly string[] {
  return WEEKDAYS[locale];
}
