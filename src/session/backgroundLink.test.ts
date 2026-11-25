import type { AppStateStatus } from 'react-native';
import { BackgroundLinkController } from './backgroundLink';
import type { AppStateSource } from './links';
import { createStore } from './store';

function setup(options: { supported?: boolean; refuse?: boolean } = {}) {
  let running = false;
  const calls: string[] = [];
  const times: boolean[] = [];
  let stopListener: () => void = () => undefined;
  const prefs = createStore({ notifications: false, backgroundDelivery: true });
  const paired = createStore(true);
  let keepOpen: () => boolean = () => false;
  let onChange: (state: AppStateStatus) => void = () => undefined;
  const appState: AppStateSource = {
    currentState: 'active',
    addEventListener: (_type: 'change', listener: (state: AppStateStatus) => void) => { onChange = listener; return { remove: () => undefined }; },
  };
  const controller = new BackgroundLinkController({
    service: {
      isSupported: () => options.supported ?? true,
      isRunning: () => running,
      start: () => {
        calls.push('start');
        if (options.refuse) return false;
        running = true;
        return true;
      },
      stop: () => { calls.push('stop'); running = false; },
      onStopped: (listener) => { stopListener = listener; return () => undefined; },
      setBackgroundTime: (enabled) => { times.push(enabled); },
    },
    preferences: { state: prefs, setBackgroundDelivery: (backgroundDelivery) => prefs.set((state) => ({ ...state, backgroundDelivery })) },
    hasBackends: paired,
    links: { setBackgroundKeepOpen: (condition) => { keepOpen = condition; }, backgroundRuleChanged: () => calls.push('rule') },
    texts: () => ({ title: 'TodeX', text: 'Connected', stop: 'Stop' }),
  });
  controller.attach(appState);
  return {
    calls, times, prefs, paired,
    keepOpen: () => keepOpen(),
    change: (state: AppStateStatus) => onChange(state),
    userStop: () => { running = false; stopListener(); },
  };
}

test('the service runs while alerts and background delivery are on, and the links stay open only then', () => {
  const { calls, prefs, keepOpen, paired } = setup();
  expect(calls).toEqual([]);
  prefs.set({ notifications: true, backgroundDelivery: true });
  expect(calls).toEqual(['start', 'rule']);
  expect(keepOpen()).toBe(true);
  prefs.set({ notifications: true, backgroundDelivery: false });
  expect(calls).toEqual(['start', 'rule', 'stop', 'rule']);
  expect(keepOpen()).toBe(false);
  prefs.set({ notifications: true, backgroundDelivery: true });
  paired.set(false);
  expect(calls.slice(-2)).toEqual(['stop', 'rule']);
});

test('it starts only while the app is active (Android refuses from the background)', () => {
  const { calls, prefs, change } = setup();
  change('background');
  prefs.set({ notifications: true, backgroundDelivery: true });
  expect(calls).toEqual([]);
  change('active');
  expect(calls).toEqual(['start', 'rule']);
});

test('stopping it from its notification turns background delivery off', () => {
  const { calls, prefs, userStop, keepOpen } = setup();
  prefs.set({ notifications: true, backgroundDelivery: true });
  userStop();
  expect(prefs.get().backgroundDelivery).toBe(false);
  expect(keepOpen()).toBe(false);
  expect(calls).toEqual(['start', 'rule', 'rule']);
});

test('without the native service, or when the system refuses, nothing changes', () => {
  const missing = setup({ supported: false });
  missing.prefs.set({ notifications: true, backgroundDelivery: true });
  expect(missing.calls).toEqual([]);
  const refused = setup({ refuse: true });
  refused.prefs.set({ notifications: true, backgroundDelivery: true });
  expect(refused.calls).toEqual(['start']);
  expect(refused.keepOpen()).toBe(false);
});

test('iOS background time is asked for while a backend is paired, whatever the alert settings', () => {
  const { times, paired, prefs } = setup({ supported: false });
  expect(times).toEqual([true]);
  prefs.set({ notifications: true, backgroundDelivery: false });
  paired.set(false);
  expect(times).toEqual([true, false]);
  paired.set(true);
  expect(times).toEqual([true, false, true]);
});
