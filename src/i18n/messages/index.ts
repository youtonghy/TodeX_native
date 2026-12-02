import type { Locale } from '../locales';
import { en } from './en';
import { ja } from './ja';
import { ko } from './ko';
import type { Messages } from './types';
import { zhCN } from './zh-CN';

export type { MessageKey, Messages } from './types';

export const messages: Record<Locale, Messages> = {
  en,
  'zh-CN': zhCN,
  ja,
  ko,
};
