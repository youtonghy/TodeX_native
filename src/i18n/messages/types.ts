import type { en } from './en';

export type MessageKey = keyof typeof en;
/** Every locale defines every key; a missing translation is a type error. */
export type Messages = Record<MessageKey, string>;
