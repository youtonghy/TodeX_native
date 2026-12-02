import { matchShortcutKey, type ShortcutCombo, type ShortcutId } from '../session/shortcuts';

export type HardwareShortcut = { id: ShortcutId; combo: ShortcutCombo; title: string };

/** The web build listens to `keydown` itself, as the desktop's `useAppShortcuts`. */
export const usesWebKeys = true;

const apple = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);
let live: readonly HardwareShortcut[] = [];

function isEditable(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest('input, textarea, [contenteditable="true"], [contenteditable=""]'));
}

export function setHardwareShortcuts(list: readonly HardwareShortcut[]): void {
  live = list;
}

export function onHardwareShortcut(listener: (id: ShortcutId) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.repeat || event.isComposing) return;
    const id = matchShortcutKey(event, live, apple);
    if (!id) return;
    const shortcut = live.find((entry) => entry.id === id);
    // As the desktop's: Option is a dead-key modifier on macOS (⌥N → ˜), and
    // Mod+L is left to text fields; neither is taken while typing.
    if ((shortcut?.combo.alt || id === 'quickSearch') && isEditable(event.target)) return;
    event.preventDefault();
    listener(id);
  };
  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}
