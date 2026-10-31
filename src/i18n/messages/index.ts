import type { Locale } from '../locales';
import { en } from './en';
import type { Messages } from './types';
import { zhCN } from './zh-CN';

export type { MessageKey, Messages } from './types';

export const messages: Record<Locale, Messages> = {
  en,
  'zh-CN': zhCN,
};
