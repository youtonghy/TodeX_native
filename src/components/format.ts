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
  return getLocale() === 'zh-CN'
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

/** `1.2k`, `3.4M`: token counts as the desktop's home tiles show them. */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}
