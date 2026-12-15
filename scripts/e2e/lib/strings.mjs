import { en } from '../../../src/i18n/messages/en.ts';
import { ja } from '../../../src/i18n/messages/ja.ts';
import { ko } from '../../../src/i18n/messages/ko.ts';
import { zhCN } from '../../../src/i18n/messages/zh-CN.ts';

const MESSAGES = { en, 'zh-CN': zhCN, ja, ko };
/** What iOS calls each of the app's locales. */
const SYSTEM_LANGUAGES = { en: 'en-US', 'zh-CN': 'zh-Hans-CN', ja: 'ja-JP', ko: 'ko-KR' };

export const LOCALES = Object.keys(MESSAGES);
export const systemLanguage = (locale) => SYSTEM_LANGUAGES[locale];

/**
 * The app's own strings, so the flows name a control by its message key and
 * survive a copy edit. Plural messages are not supported: match those by a
 * regular expression instead.
 */
export function translator(locale) {
  const messages = MESSAGES[locale];
  return (key, params = {}) => {
    const message = messages[key];
    if (message === undefined) throw new Error(`No message "${key}" in src/i18n/messages (${locale}): was the key renamed?`);
    if (message.includes(', plural,')) throw new Error(`"${key}" is a plural message: match it by a regular expression.`);
    return message.replace(/\{(\w+)\}/g, (hole, name) => (name in params ? String(params[name]) : hole));
  };
}
