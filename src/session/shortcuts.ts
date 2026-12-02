import { useEffect, useRef } from 'react';
import type { MessageKey, MessageParams } from '../i18n';
import { createStore, type Store } from './store';

/**
 * App-level hardware keyboard shortcuts, the subset of the desktop's
 * (`src/renderer/lib/shortcuts.ts`) that has a target on a phone or tablet,
 * plus ⌘W for the workbench's tab. Screens register handlers while they are
 * shown (`useShortcuts`); the platform layer (`modules/composer-keys`'
 * `AppShortcuts`) is told which shortcuts are live, so iPadOS's ⌘-hold
 * overlay and Android's Meta+/ helper list only what does something now.
 */

const TAB_DIGITS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
export type WorkbenchTabShortcutId = `workbenchTab${typeof TAB_DIGITS[number]}`;

export type ShortcutId =
  | 'newConversation'
  | 'newWorkspace'
  | 'kanban'
  | 'sshTerminal'
  | 'gitActions'
  | 'toggleSidebar'
  | 'toggleAside'
  | 'quickSearch'
  | 'closeWorkbenchTab'
  | WorkbenchTabShortcutId;

/** A key combination: ⌘ on Apple keyboards, Ctrl elsewhere, always held. */
export type ShortcutCombo = {
  /** The key's character without modifiers: a lowercase letter or a digit. */
  input: string;
  shift?: boolean;
  alt?: boolean;
};

type ShortcutDefinition = ShortcutCombo & { title: MessageKey; titleParams?: MessageParams };

const tab = (digit: typeof TAB_DIGITS[number]): ShortcutDefinition => ({ input: String(digit), title: 'shortcuts.workbenchTab', titleParams: { index: digit } });

/** The desktop's combinations (`COMBOS`); ⌘W is the phone's own. */
const SHORTCUTS: Record<ShortcutId, ShortcutDefinition> = {
  newConversation: { input: 'n', title: 'sidebar.newConversation' },
  newWorkspace: { input: 'n', shift: true, title: 'sidebar.newWorkspace' },
  quickSearch: { input: 'l', title: 'sidebar.quickSearch' },
  toggleSidebar: { input: 'b', title: 'shortcuts.toggleSidebar' },
  toggleAside: { input: 'b', alt: true, title: 'shortcuts.toggleAside' },
  gitActions: { input: 'g', shift: true, title: 'app.githubActions' },
  kanban: { input: 'k', shift: true, title: 'sidebar.kanban' },
  sshTerminal: { input: 't', shift: true, title: 'sidebar.terminal' },
  closeWorkbenchTab: { input: 'w', title: 'shortcuts.closeWorkbenchTab' },
  workbenchTab1: tab(1),
  workbenchTab2: tab(2),
  workbenchTab3: tab(3),
  workbenchTab4: tab(4),
  workbenchTab5: tab(5),
  workbenchTab6: tab(6),
  workbenchTab7: tab(7),
  workbenchTab8: tab(8),
  workbenchTab9: tab(9),
};

/** The order shortcuts are listed in (the system overlays keep it). */
export const SHORTCUT_IDS = Object.keys(SHORTCUTS) as ShortcutId[];

/** The shortcut that selects the workbench tab at `index`, for the first nine (the desktop's `workbenchTabShortcut`). */
export function workbenchTabShortcut(index: number): ShortcutId | null {
  return index >= 0 && index < TAB_DIGITS.length ? `workbenchTab${TAB_DIGITS[index]}` : null;
}

/**
 * The combination for `id` on this platform, or null where it cannot be had.
 * Browsers keep ⌘N, ⇧⌘N, ⇧⌘T and ⌘W for themselves, so on the web the "new"
 * actions take Option instead, as the desktop's web build does, and ⌘W is not offered.
 */
export function shortcutCombo(id: ShortcutId, web: boolean): ShortcutCombo | null {
  const { input, shift, alt } = SHORTCUTS[id];
  if (!web) return { input, shift, alt };
  if (id === 'closeWorkbenchTab') return null;
  if (id === 'newConversation' || id === 'newWorkspace' || id === 'sshTerminal') return { input, shift, alt: true };
  return { input, shift, alt };
}

/** The parts of a DOM `KeyboardEvent` the web build matches on. */
export type KeyLike = { code: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean };

/** The DOM `KeyboardEvent.code` of a combination's key (`KeyN`, `Digit1`). */
function keyCode(input: string): string {
  return /^[0-9]$/.test(input) ? `Digit${input}` : `Key${input.toUpperCase()}`;
}

/**
 * The shortcut a key press on the web build means, as the desktop's
 * `matchesCombo`: by physical key (Option makes dead keys on macOS), ⌘ on
 * Apple devices and Ctrl elsewhere, the other one up.
 */
export function matchShortcutKey(event: KeyLike, live: readonly { id: ShortcutId; combo: ShortcutCombo }[], apple: boolean): ShortcutId | null {
  if (!(apple ? event.metaKey : event.ctrlKey) || (apple ? event.ctrlKey : event.metaKey)) return null;
  const found = live.find(({ combo }) => Boolean(combo.shift) === event.shiftKey
    && Boolean(combo.alt) === event.altKey
    && keyCode(combo.input) === event.code);
  return found?.id ?? null;
}

export function shortcutTitle(id: ShortcutId, translate: (key: MessageKey, params?: MessageParams) => string): string {
  const { title, titleParams } = SHORTCUTS[id];
  return translate(title, titleParams);
}

export type ShortcutHandlers = Partial<Record<ShortcutId, () => void>>;

type Registration = { handler: () => void };

/**
 * Who answers each shortcut. A shortcut can be registered by several screens
 * at once (the phone's list under a pushed one, say): the newest registration
 * answers until it goes, then the one before it again.
 */
export class ShortcutRegistry {
  /** The shortcuts something answers, in `SHORTCUT_IDS` order. */
  readonly active: Store<readonly ShortcutId[]> = createStore<readonly ShortcutId[]>([]);
  private readonly stacks = new Map<ShortcutId, Registration[]>();

  /** Registers `handler` for `id`; the returned function removes it again. */
  register(id: ShortcutId, handler: () => void): () => void {
    const registration: Registration = { handler };
    const stack = this.stacks.get(id) ?? [];
    stack.push(registration);
    this.stacks.set(id, stack);
    this.publish();
    return () => {
      const current = this.stacks.get(id);
      if (!current) return;
      const index = current.indexOf(registration);
      if (index < 0) return;
      current.splice(index, 1);
      if (!current.length) this.stacks.delete(id);
      this.publish();
    };
  }

  /** Runs the newest handler for `id`; false when nothing answers it. */
  dispatch(id: ShortcutId): boolean {
    const stack = this.stacks.get(id);
    const top = stack?.[stack.length - 1];
    if (!top) return false;
    top.handler();
    return true;
  }

  private publish(): void {
    const next = SHORTCUT_IDS.filter((id) => this.stacks.has(id));
    const current = this.active.get();
    if (next.length === current.length && next.every((id, index) => id === current[index])) return;
    this.active.set(next);
  }
}

export const shortcuts = new ShortcutRegistry();

export function isShortcutId(value: string): value is ShortcutId {
  return (SHORTCUT_IDS as readonly string[]).includes(value);
}

/**
 * Registers `handlers` while `enabled` (a screen passes whether it is shown).
 * Handlers are read through a ref, so only the set of shortcuts given, not
 * new functions on every render, registers again.
 */
export function useShortcuts(handlers: ShortcutHandlers, enabled = true, registry: ShortcutRegistry = shortcuts): void {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });
  const ids = enabled ? SHORTCUT_IDS.filter((id) => handlers[id] !== undefined).join(' ') : '';
  useEffect(() => {
    if (!ids) return;
    const removals = ids.split(' ').filter(isShortcutId).map((id) => registry.register(id, () => ref.current[id]?.()));
    return () => removals.forEach((remove) => remove());
  }, [ids, registry]);
}
