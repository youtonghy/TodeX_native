import type { KeyValueStore, SecretStore } from '../platform/storage';
import { BackendStore, UNPAIRED_TRANSPORT, backendLabelColor, isPaired, isPointToPoint } from './backends';

function memoryStorage() {
  const kvData = new Map<string, unknown>();
  const secretData = new Map<string, string>();
  const kv: KeyValueStore = {
    getJson: async (key) => kvData.get(key) ?? null,
    setJson: async (key, value) => { kvData.set(key, JSON.parse(JSON.stringify(value))); },
    remove: async (key) => { kvData.delete(key); },
  };
  const secrets: SecretStore = {
    get: async (key) => secretData.get(key) ?? null,
    set: async (key, value) => { secretData.set(key, value); },
    remove: async (key) => { secretData.delete(key); },
  };
  return { kv, secrets, kvData, secretData };
}

const PAIRED = {
  deviceSecret: 'c2VjcmV0LXNlZWQtYnl0ZXMtMzItYnl0ZXMtbG9uZyE',
  encryptionProtocol: 'ml-kem-768',
  encryptionPublicKey: 'pub',
  transportVerified: true,
} as const;

test('keys go to the secret store only, and survive a reload', async () => {
  const storage = memoryStorage();
  const store = new BackendStore(storage);
  await store.hydrate();
  const profile = await store.add({ name: '', serverUrl: '192.168.1.20:7345' });
  expect(profile.name).toBe('192.168.1.20:7345');
  expect(profile.serverUrl).toBe('http://192.168.1.20:7345');
  expect(isPaired(profile)).toBe(false);
  await store.applyPairing(profile.id, PAIRED);

  expect(JSON.stringify(storage.kvData.get('backends.v1'))).not.toContain(PAIRED.deviceSecret);
  expect(storage.secretData.get(`todex.deviceSecret.v1.${profile.id}`)).toBe(PAIRED.deviceSecret);

  const reloaded = new BackendStore(storage);
  await reloaded.hydrate();
  expect(reloaded.profiles).toHaveLength(1);
  expect(reloaded.profile(profile.id)).toMatchObject({ ...PAIRED, serverUrl: 'http://192.168.1.20:7345' });
  expect(isPaired(reloaded.profiles[0])).toBe(true);
});

test('a pin whose device key is missing loads unpaired', async () => {
  const storage = memoryStorage();
  const store = new BackendStore(storage);
  await store.hydrate();
  const profile = await store.add({ name: 'Lab', serverUrl: 'http://10.0.0.2:7345' });
  await store.applyPairing(profile.id, PAIRED);
  storage.secretData.clear();
  const reloaded = new BackendStore(storage);
  await reloaded.hydrate();
  expect(reloaded.profiles[0]).toMatchObject(UNPAIRED_TRANSPORT);
});

test('a new origin drops the device key and pin; a rename keeps them', async () => {
  const storage = memoryStorage();
  const store = new BackendStore(storage);
  await store.hydrate();
  const profile = await store.add({ name: 'Lab', serverUrl: 'http://10.0.0.2:7345' });
  await store.applyPairing(profile.id, PAIRED);
  await store.update(profile.id, { name: 'Lab 2', serverUrl: 'http://10.0.0.2:7345/' });
  expect(store.profile(profile.id)).toMatchObject({ name: 'Lab 2', ...PAIRED });
  await store.update(profile.id, { serverUrl: 'http://10.0.0.3:7345' });
  expect(store.profile(profile.id)).toMatchObject(UNPAIRED_TRANSPORT);
  expect(storage.secretData.size).toBe(0);
});

test('removal forgets the key and notifies listeners; the last point-to-point backend can go too', async () => {
  const storage = memoryStorage();
  const store = new BackendStore(storage);
  await store.hydrate();
  const first = await store.add({ name: 'A', serverUrl: 'http://10.0.0.2:7345' });
  const second = await store.add({ name: 'B', serverUrl: 'http://10.0.0.3:7345' });
  await store.applyPairing(second.id, PAIRED);
  const removed: string[] = [];
  store.onRemoved(async (id) => { removed.push(id); });

  await store.remove(second.id);
  expect(store.profiles.map((profile) => profile.id)).toEqual([first.id]);
  expect(storage.secretData.size).toBe(0);
  expect(removed).toEqual([second.id]);

  expect(store.canRemove(first.id)).toBe(true);
  await store.remove(first.id);
  expect(store.profiles).toHaveLength(0);
});

test('label colours: saved colour wins, otherwise a stable pick from the id', () => {
  const base = { id: 'backend-1', name: 'A', serverUrl: 'http://a', tenantId: 'local', createdAt: 0, updatedAt: 0, ...UNPAIRED_TRANSPORT };
  expect(backendLabelColor({ ...base, labelColor: '#22C55E' })).toBe('#22c55e');
  expect(backendLabelColor(base)).toBe(backendLabelColor({ ...base }));
});

test('a failed load blocks every save until a retry loads the saved backends', async () => {
  const storage = memoryStorage();
  const store = new BackendStore(storage);
  await store.hydrate();
  const profile = await store.add({ name: 'Lab', serverUrl: 'http://10.0.0.2:7345' });
  await store.applyPairing(profile.id, PAIRED);

  let locked = true;
  const flaky = { ...storage, secrets: { ...storage.secrets, get: async (key: string) => { if (locked) throw new Error('keychain locked'); return storage.secrets.get(key); } } };
  const reloaded = new BackendStore(flaky);
  await reloaded.hydrate();
  expect(reloaded.state.get()).toMatchObject({ hydrated: true, profiles: [], loadError: 'keychain locked' });
  await expect(reloaded.add({ name: 'Other', serverUrl: 'http://10.0.0.9:7345' })).rejects.toThrow('keychain locked');
  // Nothing was overwritten or deleted.
  expect(storage.secretData.get(`todex.deviceSecret.v1.${profile.id}`)).toBe(PAIRED.deviceSecret);

  locked = false;
  await reloaded.hydrate();
  expect(reloaded.profiles.map((item) => item.id)).toEqual([profile.id]);
  expect(reloaded.state.get().loadError).toBeUndefined();
});

test('a device group node keeps its group and node across a reload', async () => {
  const storage = memoryStorage();
  const store = new BackendStore(storage);
  await store.hydrate();
  await store.add({ name: 'p2p', serverUrl: '192.168.1.20:7345' });
  await store.addMeshNode({
    id: 'backend-mesh', name: 'nas', serverUrl: 'http://10.0.0.9:7345',
    mesh: { groupId: 'grp_AAAAAAAAAAAAAAAAAAAAAA', nodeId: 'node_AAAAAAAAAAAAAAAA', via: 'node_BBBBBBBBBBBBBBBB' }, credentials: PAIRED,
  });
  const reloaded = new BackendStore(storage);
  await reloaded.hydrate();
  expect(reloaded.profile('backend-mesh')?.mesh).toEqual({ groupId: 'grp_AAAAAAAAAAAAAAAAAAAAAA', nodeId: 'node_AAAAAAAAAAAAAAAA', via: 'node_BBBBBBBBBBBBBBBB' });
  expect(isPaired(reloaded.profile('backend-mesh') ?? reloaded.profiles[0])).toBe(true);
  // A group node is not a point-to-point backend: it goes with its group only.
  expect(isPointToPoint(reloaded.profiles[0])).toBe(true);
  expect(reloaded.canRemove('backend-mesh')).toBe(false);
  await reloaded.remove('backend-mesh');
  expect(reloaded.profile('backend-mesh')).toBeDefined();
  // Leaving a group may remove its last profile.
  await reloaded.removeMeshNode('backend-mesh');
  expect(reloaded.profiles).toHaveLength(1);
});
