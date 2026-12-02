import { AppShortcuts } from '../../modules/composer-keys';
import { isShortcutId, type ShortcutCombo, type ShortcutId } from '../session/shortcuts';

export type HardwareShortcut = { id: ShortcutId; combo: ShortcutCombo; title: string };

/** iOS and Android take the keys natively (`modules/composer-keys`); a build without that code has no shortcuts. */
export const usesWebKeys = false;

/** The shortcuts the keyboard should take now, with their titles for the system's shortcut list. */
export function setHardwareShortcuts(list: readonly HardwareShortcut[]): void {
  AppShortcuts.set(list.map(({ id, combo, title }) => ({ id, input: combo.input, shift: Boolean(combo.shift), alt: Boolean(combo.alt), title })));
}

/** Calls `listener` for each shortcut pressed; the returned function stops it. */
export function onHardwareShortcut(listener: (id: ShortcutId) => void): () => void {
  return AppShortcuts.addListener((id) => {
    if (isShortcutId(id)) listener(id);
  });
}
