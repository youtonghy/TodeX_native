import type { Locale } from '../i18n';
import { featureModeOf, PreferenceStore, TERMINAL_FONT_SIZE_DEFAULT, TERMINAL_FONT_SIZE_MAX } from './preferences';

function memoryKv(initial: Record<string, unknown> = {}) {
  const saved = new Map<string, unknown>(Object.entries(initial));
  return { saved, kv: { getJson: async (key: string) => saved.get(key) ?? null, setJson: async (key: string, value: unknown) => { saved.set(key, value); }, remove: async () => {} } };
}

function store(initial: Record<string, unknown> = {}, system: Locale = 'en') {
  const { kv, saved } = memoryKv(initial);
  const applied: Locale[] = [];
  return { saved, applied, prefs: new PreferenceStore(kv, (locale) => applied.push(locale), () => system) };
}

test('the language and font size survive a restart, and the language is applied', async () => {
  const first = store();
  first.prefs.setLanguage('zh-CN');
  first.prefs.setTerminalFontSize(16);
  expect(first.applied).toEqual(['zh-CN']);

  const second = store(Object.fromEntries(first.saved));
  await second.prefs.hydrate();
  expect(second.prefs.state.get()).toMatchObject({ language: 'zh-CN', terminalFontSize: 16 });
  expect(second.applied).toEqual(['zh-CN']);
});

test('"system" follows the system language', async () => {
  const { prefs, applied } = store({}, 'zh-CN');
  await prefs.hydrate();
  expect(applied).toEqual(['zh-CN']);
  prefs.setLanguage('en');
  prefs.setLanguage('system');
  expect(applied).toEqual(['zh-CN', 'en', 'zh-CN']);
});

test('junk reads as the defaults, sizes are clamped, and an early change wins', async () => {
  const junk = store({ 'preferences.v1': { language: 'fr', terminalFontSize: 'big', terminalCursorStyle: 'beam', terminalShellIntegration: 'no' } });
  await junk.prefs.hydrate();
  expect(junk.prefs.state.get()).toEqual({ language: 'system', appearance: 'system', terminalFontSize: TERMINAL_FONT_SIZE_DEFAULT, terminalCursorStyle: 'block', terminalShellIntegration: true, notifications: false, backgroundDelivery: true, liveActivity: true, browserLiveView: 'workbench', computerLiveView: 'composer', cameraLiveView: 'composer', features: { scheduledConversations: 'shown', terminal: 'shown', kanban: 'shown', arrange: 'shown' }, featuresMoreOpen: false, workbenchSharing: 'conversation' });
  junk.prefs.setTerminalFontSize(99);
  expect(junk.prefs.state.get().terminalFontSize).toBe(TERMINAL_FONT_SIZE_MAX);

  const early = store({ 'preferences.v1': { language: 'zh-CN', terminalFontSize: 12 } });
  const hydrating = early.prefs.hydrate();
  early.prefs.setTerminalFontSize(18);
  await hydrating;
  expect(early.prefs.state.get()).toMatchObject({ language: 'zh-CN', terminalFontSize: 18 });
});

test('the terminal cursor and shell integration survive a restart; an early change wins', async () => {
  const first = store();
  await first.prefs.hydrate();
  expect(first.prefs.state.get()).toMatchObject({ terminalCursorStyle: 'block', terminalShellIntegration: true });
  first.prefs.setTerminalCursorStyle('underline');
  first.prefs.setTerminalShellIntegration(false);

  const second = store(Object.fromEntries(first.saved));
  await second.prefs.hydrate();
  expect(second.prefs.state.get()).toMatchObject({ terminalCursorStyle: 'underline', terminalShellIntegration: false });

  const early = store(Object.fromEntries(first.saved));
  const hydrating = early.prefs.hydrate();
  early.prefs.setTerminalCursorStyle('bar');
  await hydrating;
  expect(early.prefs.state.get()).toMatchObject({ terminalCursorStyle: 'bar', terminalShellIntegration: false });
});

test('notifications stay off until turned on; background delivery defaults on and both survive a restart', async () => {
  const first = store();
  await first.prefs.hydrate();
  expect(first.prefs.state.get()).toMatchObject({ notifications: false, backgroundDelivery: true });
  first.prefs.setNotifications(true);
  first.prefs.setBackgroundDelivery(false);

  const second = store(Object.fromEntries(first.saved));
  await second.prefs.hydrate();
  expect(second.prefs.state.get()).toMatchObject({ notifications: true, backgroundDelivery: false });
});

test('live view placements default to the workbench (browser) and the composer (Computer Use, camera), and survive a restart', async () => {
  const first = store({ 'preferences.v1': { browserLiveView: 'side', computerLiveView: 42, cameraLiveView: 'pip' } });
  await first.prefs.hydrate();
  expect(first.prefs.state.get()).toMatchObject({ browserLiveView: 'workbench', computerLiveView: 'composer', cameraLiveView: 'composer' });
  first.prefs.setLiveView('browser', 'composer');
  first.prefs.setLiveView('computer', 'workbench');
  first.prefs.setLiveView('camera', 'workbench');

  const second = store(Object.fromEntries(first.saved));
  await second.prefs.hydrate();
  expect(second.prefs.state.get()).toMatchObject({ browserLiveView: 'composer', computerLiveView: 'workbench', cameraLiveView: 'workbench' });
});

test('the appearance follows the system until picked, survives a restart, and junk reads as the system', async () => {
  const first = store();
  await first.prefs.hydrate();
  expect(first.prefs.state.get().appearance).toBe('system');
  first.prefs.setAppearance('dark');
  const second = store(Object.fromEntries(first.saved));
  await second.prefs.hydrate();
  expect(second.prefs.state.get().appearance).toBe('dark');
  const junk = store({ 'preferences.v1': { appearance: 'sepia' } });
  await junk.prefs.hydrate();
  expect(junk.prefs.state.get().appearance).toBe('system');
});

test('feature modes default to shown, read junk as shown, and survive a restart', async () => {
  const first = store({ 'preferences.v1': { features: { terminal: 'hidden', kanban: 'folded', arrange: 'folded' } } });
  await first.prefs.hydrate();
  expect(first.prefs.state.get().features).toEqual({ scheduledConversations: 'shown', terminal: 'shown', kanban: 'folded', arrange: 'folded' });
  first.prefs.setFeatureMode('scheduledConversations', 'off');
  first.prefs.setFeaturesMoreOpen(true);

  const second = store(Object.fromEntries(first.saved));
  await second.prefs.hydrate();
  expect(second.prefs.state.get()).toMatchObject({ features: { scheduledConversations: 'off', terminal: 'shown', kanban: 'folded', arrange: 'folded' }, featuresMoreOpen: true });
  expect(featureModeOf(second.prefs.state.get().features, 'arrange')).toBe('off');
  second.prefs.setFeatureMode('scheduledConversations', 'shown');
  expect(featureModeOf(second.prefs.state.get().features, 'arrange')).toBe('folded');
});

test('workbench sharing defaults to per conversation, reads junk as that, and survives a restart', async () => {
  const junk = store({ 'preferences.v1': { workbenchSharing: 'global' } });
  await junk.prefs.hydrate();
  expect(junk.prefs.state.get().workbenchSharing).toBe('conversation');
  junk.prefs.setWorkbenchSharing('workspace');

  const second = store(Object.fromEntries(junk.saved));
  await second.prefs.hydrate();
  expect(second.prefs.state.get().workbenchSharing).toBe('workspace');
});
