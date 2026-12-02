import { translate } from '../i18n';
import { ShortcutRegistry, matchShortcutKey, shortcutCombo, shortcutTitle, workbenchTabShortcut, type KeyLike, type ShortcutCombo, type ShortcutId } from './shortcuts';

const key = (code: string, mods: Partial<Omit<KeyLike, 'code'>> = {}): KeyLike => ({ code, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...mods });

test('the newest registration answers, and the one before it again once it goes', () => {
  const registry = new ShortcutRegistry();
  const calls: string[] = [];
  const removeList = registry.register('quickSearch', () => calls.push('list'));
  const removeSidebar = registry.register('quickSearch', () => calls.push('sidebar'));
  expect(registry.dispatch('quickSearch')).toBe(true);
  removeSidebar();
  registry.dispatch('quickSearch');
  removeList();
  expect(registry.dispatch('quickSearch')).toBe(false);
  expect(calls).toEqual(['sidebar', 'list']);
});

test('the live list follows registrations in a fixed order and changes only when the set does', () => {
  const registry = new ShortcutRegistry();
  const lists: (readonly ShortcutId[])[] = [];
  registry.active.subscribe(() => lists.push(registry.active.get()));
  const removeGit = registry.register('gitActions', () => {});
  const removeNew = registry.register('newConversation', () => {});
  const removeSecond = registry.register('newConversation', () => {});
  removeSecond();
  removeSecond();
  removeNew();
  removeGit();
  expect(lists).toEqual([['gitActions'], ['newConversation', 'gitActions'], ['gitActions'], []]);
});

test('the web build moves the browser-reserved keys to Option and drops Mod+W', () => {
  expect(shortcutCombo('newConversation', false)).toEqual({ input: 'n', shift: undefined, alt: undefined });
  expect(shortcutCombo('newConversation', true)).toEqual({ input: 'n', shift: undefined, alt: true });
  expect(shortcutCombo('sshTerminal', true)).toEqual({ input: 't', shift: true, alt: true });
  expect(shortcutCombo('closeWorkbenchTab', false)).toEqual({ input: 'w', shift: undefined, alt: undefined });
  expect(shortcutCombo('closeWorkbenchTab', true)).toBeNull();
});

test('workbench tabs map to Mod+1…9 by position, and titles are translated', () => {
  expect(workbenchTabShortcut(0)).toBe('workbenchTab1');
  expect(workbenchTabShortcut(8)).toBe('workbenchTab9');
  expect(workbenchTabShortcut(9)).toBeNull();
  expect(workbenchTabShortcut(-1)).toBeNull();
  expect(shortcutCombo('workbenchTab3', false)?.input).toBe('3');
  expect(shortcutTitle('workbenchTab3', (k, params) => translate('en', k, params))).toBe('Workbench tab 3');
  expect(shortcutTitle('newConversation', (k, params) => translate('zh-CN', k, params))).toBe(translate('zh-CN', 'sidebar.newConversation'));
});

test('web key presses match by physical key with the platform modifier and nothing extra', () => {
  const live: { id: ShortcutId; combo: ShortcutCombo }[] = [
    { id: 'toggleSidebar', combo: { input: 'b' } },
    { id: 'toggleAside', combo: { input: 'b', alt: true } },
    { id: 'gitActions', combo: { input: 'g', shift: true } },
    { id: 'workbenchTab2', combo: { input: '2' } },
  ];
  expect(matchShortcutKey(key('KeyB', { metaKey: true }), live, true)).toBe('toggleSidebar');
  expect(matchShortcutKey(key('KeyB', { metaKey: true, altKey: true }), live, true)).toBe('toggleAside');
  expect(matchShortcutKey(key('KeyB', { ctrlKey: true }), live, true)).toBeNull();
  expect(matchShortcutKey(key('KeyB', { ctrlKey: true }), live, false)).toBe('toggleSidebar');
  expect(matchShortcutKey(key('KeyB', { ctrlKey: true, metaKey: true }), live, false)).toBeNull();
  expect(matchShortcutKey(key('KeyG', { metaKey: true }), live, true)).toBeNull();
  expect(matchShortcutKey(key('KeyG', { metaKey: true, shiftKey: true }), live, true)).toBe('gitActions');
  expect(matchShortcutKey(key('Digit2', { metaKey: true }), live, true)).toBe('workbenchTab2');
  expect(matchShortcutKey(key('KeyN', { metaKey: true }), live, true)).toBeNull();
});
