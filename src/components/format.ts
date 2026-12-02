import { getLocale, t } from '../i18n';

/** "Just now", "5 min ago", "3 h ago", "2 d ago", then the date (no Intl.RelativeTimeFormat: Hermes may lack it). */
export function relativeTime(timestamp: number, now = Date.now()): string {
  if (!timestamp) return '';
  const minutes = Math.floor((now - timestamp) / 60_000);
  if (minutes < 1) return t('time.justNow');
  if (minutes < 60) return t('time.minutes', { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('time.hours', { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return t('time.days', { count: days });
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return getLocale() !== 'en'
    ? `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`
    : `${pad(date.getMonth() + 1)}/${pad(date.getDate())}/${date.getFullYear()}`;
}

/**
 * A byte count for people: KB under a megabyte, else MB with one decimal. The
 * number and unit are joined by a no-break space, so a wrapping value never
 * leaves the unit alone on the next line.
 */
export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}\u00a0KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}\u00a0MB`;
}

/** `1.2k`, `3.4M`: token counts in the context ring and the goal bar. */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

/** Compact units per locale, smallest first: ICU's short forms. */
const USAGE_UNITS: Record<string, readonly (readonly [number, string])[]> = {
  en: [[1e3, 'K'], [1e6, 'M'], [1e9, 'B'], [1e12, 'T']],
  'zh-CN': [[1e4, '万'], [1e8, '亿'], [1e12, '万亿']],
  ja: [[1e4, '万'], [1e8, '億'], [1e12, '兆']],
  ko: [[1e4, '만'], [1e8, '억'], [1e12, '조']],
};

const grouped = (value: number) => {
  const [whole = '0', fraction] = String(value).split('.');
  const digits = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${digits}.${fraction}` : digits;
};

/**
 * Token counts on the home page as the desktop's `usageFormat.formatTokens`
 * writes them: `Intl.NumberFormat(locale, { notation: compact from 10,000,
 * maximumFractionDigits: 1 })`, so `9,532`, `12.3K` / `1.2万`. Written out by
 * hand: Hermes' `Intl` may lack compact notation.
 */
export function formatUsageTokens(count: number, locale: string = getLocale()): string {
  const value = Math.max(0, count);
  const oneDecimal = (n: number) => Math.round(n * 10) / 10;
  if (value < 10_000) return grouped(oneDecimal(value));
  const units = USAGE_UNITS[locale] ?? USAGE_UNITS.en ?? [];
  let index = units.findLastIndex(([size]) => size <= value);
  if (index < 0) return grouped(oneDecimal(value));
  let scaled = oneDecimal(value / (units[index]?.[0] ?? 1));
  // Rounding up to the next unit's size moves to that unit (999,960 is 1M, not 1000K).
  const next = units[index + 1];
  const current = units[index];
  if (next && current && scaled * current[0] >= next[0]) {
    index += 1;
    scaled = oneDecimal(value / next[0]);
  }
  return `${grouped(scaled)}${units[index]?.[1] ?? ''}`;
}
