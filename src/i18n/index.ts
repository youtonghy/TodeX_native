import { useSyncExternalStore } from 'react';
import { DEFAULT_LOCALE, detectLocale, type Locale } from './locales';
import { messages, type MessageKey } from './messages';

export { LOCALE_LABELS, SUPPORTED_LOCALES, detectLocale, matchLocale } from './locales';
export type { Locale } from './locales';
export type { MessageKey } from './messages';

export type MessageParams = Record<string, string | number>;

const listeners = new Set<() => void>();
const pluralRules = new Map<Locale, Intl.PluralRules>();
let currentLocale: Locale = detectLocale();

export function getLocale(): Locale {
  return currentLocale;
}

/** Switches the language for the whole app; subscribers are notified synchronously. */
export function setLocale(locale: Locale): void {
  if (locale === currentLocale) return;
  currentLocale = locale;
  listeners.forEach((listener) => listener());
}

export function subscribeLocale(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function pluralCategory(locale: Locale, count: number): Intl.LDMLPluralRule {
  // Hermes may ship without Intl.PluralRules; English, Chinese, Japanese and Korean need only this.
  if (typeof Intl === 'undefined' || typeof Intl.PluralRules !== 'function') {
    return locale === 'en' && count === 1 ? 'one' : 'other';
  }
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

// Same ICU subset as TodeX_desktop: {name} interpolation and
// {count, plural, one {# file} other {# files}} with '#' as the number.
function format(template: string, locale: Locale, params?: MessageParams): string {
  if (!params) return template;
  return template
    .replace(/\{(\w+),\s*plural,((?:\s*[=\w]+\s*\{[^{}]*\})+)\s*\}/g, (_match, name: string, branches: string) => {
      const value = Number(params[name]);
      const options = new Map<string, string>();
      for (const branch of branches.matchAll(/([=\w]+)\s*\{([^{}]*)\}/g)) options.set(branch[1], branch[2]);
      const text = options.get(`=${value}`) ?? options.get(pluralCategory(locale, value)) ?? options.get('other') ?? '';
      return text.replace(/#/g, String(params[name]));
    })
    .replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

export function translate(locale: Locale, key: MessageKey, params?: MessageParams): string {
  return format(messages[locale][key] ?? messages[DEFAULT_LOCALE][key] ?? key, locale, params);
}

/** For plain modules (session code, helpers); components use `useT()` to re-render on a language change. */
export function t(key: MessageKey, params?: MessageParams): string {
  return translate(currentLocale, key, params);
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale);
}

export function useT(): typeof t {
  useLocale();
  return t;
}
