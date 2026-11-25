import { generateDeviceIdentity } from '@todex/protocol/deviceAuth';
import type { AppStateStatus } from 'react-native';
import type { KeyValueStore, SecretStore } from '../platform/storage';
import { BackendStore } from './backends';
import type { LinkDeps } from './link';
import { BACKGROUND_LIMIT_MS, LinkManager, type AppStateSource } from './links';

function memoryStore() {
  const kv: KeyValueStore = { getJson: async () => null, setJson: async () => undefined, remove: async () => undefined };
  const secrets: SecretStore = { get: async () => null, set: async () => undefined, remove: async () => undefined };
  return new BackendStore({ kv, secrets });
}

function setup() {
  const timers: { callback: () => void; ms: number }[] = [];
  const policyCalls: string[] = [];
  const deps: LinkDeps = {
    // Never settles: links stay `connecting`, which is all these tests need.
    verifyPolicy: async (profile) => { policyCalls.push(profile.serverUrl); await new Promise(() => undefined); },
    createTransport: () => { throw new Error('unused'); },
    probe: async () => { throw new Error('unused'); },
    startVerification: () => { throw new Error('unused'); },
    random: () => 0.5,
    now: () => 0,
    setTimeout: (callback, ms) => { timers.push({ callback, ms }); return timers.length; },
    clearTimeout: () => undefined,
  };
  let onChange: (state: AppStateStatus) => void = () => undefined;
  const appState: AppStateSource = {
    currentState: 'active',
    addEventListener: (_type: 'change', listener: (state: AppStateStatus) => void) => { onChange = listener; return { remove: () => undefined }; },
  };
  const store = memoryStore();
  const manager = new LinkManager(store, deps);
  return { store, manager, timers, policyCalls, appState, change: (state: AppStateStatus) => onChange(state) };
}

const pin = (secret: string) => ({ deviceSecret: secret, encryptionProtocol: 'ml-kem-768' as const, encryptionPublicKey: 'pub', transportVerified: true });

test('only paired backends get a link; a new key replaces it', async () => {
  const { store, manager, appState, policyCalls } = setup();
  await store.hydrate();
  manager.attach(appState);
  const backend = await store.add({ name: 'Lab', serverUrl: 'http://10.0.0.2:7345' });
  expect(manager.link(backend.id)).toBeUndefined();
  await store.applyPairing(backend.id, pin(generateDeviceIdentity().secretKey));
  const first = manager.link(backend.id);
  expect(first).toBeDefined();
  expect(manager.statuses.get()[backend.id]?.phase).toBe('connecting');
  await store.update(backend.id, { name: 'Renamed' });
  expect(manager.link(backend.id)).toBe(first);
  await store.applyPairing(backend.id, pin(generateDeviceIdentity().secretKey));
  expect(manager.link(backend.id)).not.toBe(first);
  expect(policyCalls).toHaveLength(2);
  await store.update(backend.id, { serverUrl: 'http://10.0.0.3:7345' });
  expect(manager.link(backend.id)).toBeUndefined();
  expect(manager.statuses.get()[backend.id]).toBeUndefined();
});

test('the links stay open in the background up to the limit; returning reconnects', async () => {
  const { store, manager, appState, timers, change } = setup();
  await store.hydrate();
  manager.attach(appState);
  const backend = await store.add({ name: 'Lab', serverUrl: 'http://10.0.0.2:7345' });
  await store.applyPairing(backend.id, pin(generateDeviceIdentity().secretKey));
  change('background');
  // Only the limit closes them, and only one close is ever pending.
  expect(manager.statuses.get()[backend.id]?.phase).toBe('connecting');
  change('inactive');
  change('background');
  const closeTimers = timers.filter((entry) => entry.ms === BACKGROUND_LIMIT_MS);
  expect(closeTimers).toHaveLength(1);
  closeTimers[0]?.callback();
  expect(manager.statuses.get()[backend.id]?.phase).toBe('idle');
  change('active');
  expect(manager.statuses.get()[backend.id]?.phase).toBe('connecting');
});

test('a disconnected backend stays closed, also after returning to the foreground, until connected', async () => {
  const { store, manager, appState, change, policyCalls } = setup();
  await store.hydrate();
  manager.attach(appState);
  const backend = await store.add({ name: 'Lab', serverUrl: 'http://10.0.0.2:7345' });
  await store.applyPairing(backend.id, pin(generateDeviceIdentity().secretKey));
  manager.disconnect(backend.id);
  expect(manager.statuses.get()[backend.id]?.phase).toBe('idle');
  expect(manager.disconnected.get()).toEqual([backend.id]);
  change('background');
  change('active');
  expect(manager.statuses.get()[backend.id]?.phase).toBe('idle');
  // A changed key builds a new link, which still waits for `connect`.
  await store.applyPairing(backend.id, pin(generateDeviceIdentity().secretKey));
  expect(manager.statuses.get()[backend.id]?.phase).toBe('idle');
  expect(policyCalls).toHaveLength(1);
  manager.connect(backend.id);
  expect(manager.disconnected.get()).toEqual([]);
  expect(manager.statuses.get()[backend.id]?.phase).toBe('connecting');
  // Removing the backend forgets the choice.
  manager.disconnect(backend.id);
  await store.update(backend.id, { serverUrl: 'http://10.0.0.3:7345' });
  expect(manager.disconnected.get()).toEqual([]);
});

test('the links stay open in the background while the keep-open condition holds', async () => {
  const { store, manager, appState, timers, change } = setup();
  await store.hydrate();
  manager.attach(appState);
  const backend = await store.add({ name: 'Lab', serverUrl: 'http://10.0.0.2:7345' });
  await store.applyPairing(backend.id, pin(generateDeviceIdentity().secretKey));
  let keepOpen = true;
  manager.setBackgroundKeepOpen(() => keepOpen);
  change('background');
  const closeTimers = () => timers.filter((entry) => entry.ms === BACKGROUND_LIMIT_MS);
  expect(closeTimers()).toHaveLength(1);
  closeTimers()[0]?.callback();
  expect(manager.statuses.get()[backend.id]?.phase).toBe('connecting');
  // The service stopped: the usual limit starts again, then the links close.
  keepOpen = false;
  manager.backgroundRuleChanged();
  expect(closeTimers()).toHaveLength(2);
  closeTimers()[1]?.callback();
  expect(manager.statuses.get()[backend.id]?.phase).toBe('idle');
  // In the foreground a change of the rule schedules nothing.
  change('active');
  manager.backgroundRuleChanged();
  expect(closeTimers()).toHaveLength(2);
});
