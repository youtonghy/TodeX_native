import { decodeBase64Url, encodeBase64Url } from '@todex/protocol/deviceAuth';
import { historyRecipientId, historyRecipientKeyPairFromSeed } from '@todex/protocol/historyCrypto';
import type { HistoryWrapsFetcher } from '@todex/protocol/historyEncryption';
import type { KeyValueStore, SecretStore } from '../platform/storage';
import { ProtocolCommandError } from './commands';
import { GRANT_WATCH_MS, HistoryKeys, canResetKey, grantPending, grantRunKey, incomingGrants, recoveryMissing } from './historyKeys';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import { createStore } from './store';

// Counts key derivations; behaves as the real one.
jest.mock('@todex/protocol/historyCrypto', () => {
  const actual = jest.requireActual<typeof import('@todex/protocol/historyCrypto')>('@todex/protocol/historyCrypto');
  return { ...actual, historyRecipientKeyPairFromSeed: jest.fn(actual.historyRecipientKeyPairFromSeed) };
});
const derivations = historyRecipientKeyPairFromSeed as jest.MockedFunction<typeof historyRecipientKeyPairFromSeed>;

type Recipient = { rid: string; kind: 'device' | 'recovery'; deviceId: string | null; publicKey: string; addedAt: string; revokedAt: string | null };

/** The backend side of the §7 commands this test needs. */
type KeysPage = { items: { conversationId: string; kid: string }[]; nextCursor?: string };

function fakeBackend(options: {
  revokedRids?: string[];
  myAccess?: 'active' | 'unregistered' | 'revoked';
  keyPages?: Record<string, KeysPage>;
  onList?: (cursor: string) => void;
  /** `local` stands for a backend without device auth, where every client's key stays registered. */
  deviceId?: string;
  registerError?: () => Error | null;
} = {}) {
  const deviceId = options.deviceId ?? 'dev_phone';
  const recipients: Recipient[] = [];
  const grants: { grantId: string; rid: string; deviceId: string; requestedAt: string; status: string; publicKey?: string }[] = [];
  const calls: string[] = [];
  const fulfilled: Record<string, unknown>[] = [];
  let myRid: string | undefined;
  const revokedDevices: { deviceId: string; revokedAt: string }[] = [];
  const state = () => ({ mode: 'e2e', epoch: 1, recipients, ...(myRid ? { myRid } : {}), grants, myAccess: options.myAccess ?? (myRid ? 'active' : 'unregistered'), revokedDevices });
  const handle = async (type: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    calls.push(type);
    if (type === 'history.encryption.get') {
      return state();
    }
    if (type === 'history.recipient.revoke') {
      const recipient = recipients.find((item) => item.rid === payload.rid);
      if (recipient) {
        recipient.revokedAt = '2026-01-01T00:00:00Z';
        // Without device auth a revoke blocks no device.
        if (recipient.deviceId && recipient.deviceId !== 'local') revokedDevices.push({ deviceId: recipient.deviceId, revokedAt: recipient.revokedAt });
      }
      return state();
    }
    if (type === 'history.device.restore') {
      const index = revokedDevices.findIndex((item) => item.deviceId === payload.deviceId);
      if (index >= 0) revokedDevices.splice(index, 1);
      return state();
    }
    const publicKey = String(payload.publicKey ?? '');
    const rid = publicKey ? encodeBase64Url(historyRecipientId(decodeBase64Url(publicKey))) : '';
    if (type === 'history.recipient.register') {
      const failure = options.registerError?.();
      if (failure) throw failure;
      if (options.revokedRids?.includes(rid)) throw new ProtocolCommandError('[CONFLICT] revoked', 'rejected', 'r', 'CONFLICT');
      if (recipients.some((item) => item.rid === rid && !item.revokedAt)) return { rid };
      // With device auth a new key revokes the device's previous one.
      if (deviceId !== 'local') {
        for (const item of recipients) if (item.deviceId === deviceId && !item.revokedAt) item.revokedAt = '2026-01-02T00:00:00Z';
      }
      recipients.push({ rid, kind: 'device', deviceId, publicKey, addedAt: '', revokedAt: null });
      myRid = rid;
      return {};
    }
    if (type === 'history.recovery.set') {
      recipients.push({ rid, kind: 'recovery', deviceId: null, publicKey, addedAt: '', revokedAt: null });
      return {};
    }
    if (type === 'history.grant.request') {
      grants.push({ grantId: 'g1', rid: myRid ?? '', deviceId, requestedAt: '', status: 'pending' });
      return { grantId: 'g1' };
    }
    if (type === 'history.keys.list') {
      const cursor = typeof payload.cursor === 'string' ? payload.cursor : '';
      options.onList?.(cursor);
      return options.keyPages?.[cursor] ?? { items: [] };
    }
    // This device holds no wrap for the listed keys: each is skipped.
    if (type === 'history.keys.wraps') return { wraps: {} };
    if (type === 'history.grant.fulfill') {
      fulfilled.push(payload);
      const grant = grants.find((item) => item.grantId === payload.grantId);
      if (grant && payload.complete) grant.status = 'fulfilled';
      return { added: Array.isArray(payload.wraps) ? payload.wraps.length : 0 };
    }
    if (type === 'history.grant.dismiss') {
      const grant = grants.find((item) => item.grantId === payload.grantId);
      if (grant) grant.status = 'dismissed';
      return {};
    }
    throw new Error(`unexpected ${type}`);
  };
  const addDevice = (rid: string, deviceId: string) => recipients.push({ rid, kind: 'device', deviceId, publicKey: '', addedAt: '', revokedAt: null });
  return { handle, calls, recipients, grants, fulfilled, revokedDevices, addDevice, rid: () => myRid };
}

function setup(backend = fakeBackend()) {
  const status = createStore<LinkStatus>({ ...INITIAL_LINK_STATUS, phase: 'open', version: { name: 'todex-agentd', version: '1', deployment: 'host', pathMappings: [], historyEncryption: 1 } });
  const link: LinkHandle = { id: 'b1', status, request: backend.handle, api: () => null, fetch: async () => ({ status: 404, headers: {}, body: new Uint8Array() }) };
  let events: LinkEvents = {};
  const secretData = new Map<string, string>();
  const secrets: SecretStore = {
    get: async (key) => secretData.get(key) ?? null,
    set: async (key, value) => { secretData.set(key, value); },
    remove: async (key) => { secretData.delete(key); },
  };
  const kvData = new Map<string, unknown>();
  const kv: KeyValueStore = {
    getJson: async (key) => kvData.get(key) ?? null,
    setJson: async (key, value) => { kvData.set(key, value); },
    remove: async (key) => { kvData.delete(key); },
  };
  const keys = new HistoryKeys({ link: (id) => (id === 'b1' ? link : undefined), listen: (listener) => { events = listener; return () => undefined; } }, { secrets, kv });
  let removed: (id: string) => Promise<void> = async () => undefined;
  keys.attach({ onRemoved: (listener) => { removed = listener; return () => undefined; } });
  return { keys, backend, secretData, status, open: () => events.onOpen?.(link), remove: (id: string) => removed(id) };
}

test('the first connect creates, stores and registers this device key; a reconnect does not register again', async () => {
  const { keys, backend, secretData, open } = setup();
  open();
  await keys.refresh('b1', true);
  const view = keys.view('b1');
  expect(view.status).toBe('ready');
  expect(view.localRid).toBe(backend.rid());
  expect(secretData.get('todex.historySeed.v1.b1')).toBeDefined();
  expect(backend.calls.filter((call) => call === 'history.recipient.register')).toHaveLength(1);
  expect(recoveryMissing(view)).toBe(true);

  await keys.refresh('b1', true);
  expect(backend.calls.filter((call) => call === 'history.recipient.register')).toHaveLength(1);
});

test('a key the backend revoked is replaced by a fresh one', async () => {
  const first = setup();
  await first.keys.refresh('b1', true);
  const revokedRid = first.keys.view('b1').localRid ?? '';
  const backend = fakeBackend({ revokedRids: [revokedRid] });
  const { keys, secretData } = setup(backend);
  secretData.set('todex.historySeed.v1.b1', first.secretData.get('todex.historySeed.v1.b1') ?? '');
  await keys.refresh('b1', true);
  expect(keys.view('b1').localRid).not.toBe(revokedRid);
  expect(keys.view('b1').localRid).toBe(backend.rid());
  expect(secretData.get('todex.historySeed.v1.b1')).not.toBe(first.secretData.get('todex.historySeed.v1.b1'));
});

test('a revoked device never registers', async () => {
  const backend = fakeBackend({ myAccess: 'revoked' });
  const { keys, secretData } = setup(backend);
  await keys.refresh('b1', true);
  expect(keys.view('b1')).toMatchObject({ status: 'ready', accessRevoked: true });
  expect(backend.calls).not.toContain('history.recipient.register');
  expect(secretData.size).toBe(0);
});

test('the recovery key uploads only its public key and zeroes the seed; grant requests show as pending', async () => {
  const { keys, backend } = setup();
  await keys.refresh('b1', true);
  const draft = keys.createRecoveryDraft();
  expect(draft.words).toHaveLength(24);
  const expected = encodeBase64Url(historyRecipientKeyPairFromSeed(draft.seed).publicKey);
  await keys.confirmRecoveryKey('b1', draft);
  expect(backend.recipients.find((item) => item.kind === 'recovery')?.publicKey).toBe(expected);
  expect(draft.seed.every((byte) => byte === 0)).toBe(true);
  expect(recoveryMissing(keys.view('b1'))).toBe(false);

  await keys.requestGrant('b1');
  expect(grantPending(keys.view('b1'))).toBe(true);
});

test('removing a backend forgets its seed and view', async () => {
  const { keys, secretData, remove } = setup();
  await keys.refresh('b1', true);
  await remove('b1');
  expect(secretData.size).toBe(0);
  expect(keys.view('b1').status).toBe('idle');
});

test('a seed that cannot be read now is read again on the next decrypt', async () => {
  const { keys, secretData } = setup();
  await keys.refresh('b1', true);
  const saved = secretData.get('todex.historySeed.v1.b1') ?? '';
  const fresh = setup();
  fresh.secretData.set('todex.historySeed.v1.b1', 'AAAA');
  // A damaged seed: the decryptor comes back without it and records why.
  const first = await fresh.keys.decryptor('b1');
  expect(first.recipientIds).toEqual([]);
  expect(fresh.keys.view('b1').keyError).toBeDefined();
  fresh.secretData.set('todex.historySeed.v1.b1', saved);
  const second = await fresh.keys.decryptor('b1');
  expect(second.recipientIds).toHaveLength(1);
});

const otherDevice = encodeBase64Url(historyRecipientKeyPairFromSeed(new Uint8Array(32).fill(7)).publicKey);
const otherRid = encodeBase64Url(historyRecipientId(decodeBase64Url(otherDevice)));
const askFromOther = (backend: ReturnType<typeof fakeBackend>, grantId = 'g2') => {
  backend.grants.push({ grantId, rid: otherRid, deviceId: 'dev_laptop', requestedAt: '2026-11-01T10:00:00Z', status: 'pending', publicKey: otherDevice });
};

test('requests from other devices are offered for authorization; this device\'s own is not', async () => {
  const backend = fakeBackend();
  const { keys } = setup(backend);
  await keys.refresh('b1', true);
  await keys.requestGrant('b1');
  askFromOther(backend);
  await keys.refresh('b1');
  expect(incomingGrants(keys.view('b1')).map((grant) => grant.grantId)).toEqual(['g2']);
  expect(incomingGrants({ ...keys.view('b1'), accessRevoked: true })).toEqual([]);
});

test('authorizing re-wraps every page, finishes the grant and re-reads the state', async () => {
  const backend = fakeBackend({ keyPages: { '': { items: [{ conversationId: 'c1', kid: 'k1' }], nextCursor: 'p2' }, p2: { items: [{ conversationId: 'c2', kid: 'k2' }] } } });
  const { keys } = setup(backend);
  await keys.refresh('b1', true);
  askFromOther(backend);
  await keys.refresh('b1');
  const [grant] = incomingGrants(keys.view('b1'));
  await keys.authorizeGrant('b1', grant);
  expect(backend.fulfilled).toEqual([expect.objectContaining({ grantId: 'g2', complete: true, wraps: [] })]);
  expect(keys.grantRuns.get()[grantRunKey('b1', 'g2')]).toEqual({ running: false, progress: { processed: 2, added: 0, skipped: 2 } });
  expect(incomingGrants(keys.view('b1'))).toEqual([]);
});

test('a paused authorization resumes from its cursor', async () => {
  let pause = () => {};
  let paused = false;
  const backend = fakeBackend({
    keyPages: { '': { items: [{ conversationId: 'c1', kid: 'k1' }], nextCursor: 'p2' }, p2: { items: [{ conversationId: 'c2', kid: 'k2' }] } },
    onList: (cursor) => { if (cursor === 'p2' && !paused) { paused = true; pause(); } },
  });
  const { keys } = setup(backend);
  await keys.refresh('b1', true);
  askFromOther(backend);
  await keys.refresh('b1');
  const [grant] = incomingGrants(keys.view('b1'));
  pause = () => keys.pauseGrant('b1', 'g2');
  await keys.authorizeGrant('b1', grant);
  const run = keys.grantRuns.get()[grantRunKey('b1', 'g2')];
  expect(run).toEqual(expect.objectContaining({ running: false, progress: { processed: 1, added: 0, skipped: 1, cursor: 'p2' } }));
  expect(backend.fulfilled).toEqual([]);

  const lists = backend.calls.filter((call) => call === 'history.keys.list').length;
  await keys.authorizeGrant('b1', grant);
  // Only the remaining page is listed again.
  expect(backend.calls.filter((call) => call === 'history.keys.list').length - lists).toBe(1);
  expect(keys.grantRuns.get()[grantRunKey('b1', 'g2')]?.progress).toEqual({ processed: 2, added: 0, skipped: 2 });
  expect(backend.fulfilled).toEqual([expect.objectContaining({ grantId: 'g2', complete: true })]);
});

test('a request without a public key cannot be authorized, and a request can be dismissed', async () => {
  const backend = fakeBackend();
  const { keys } = setup(backend);
  await keys.refresh('b1', true);
  askFromOther(backend);
  await keys.refresh('b1');
  const [grant] = incomingGrants(keys.view('b1'));
  await expect(keys.authorizeGrant('b1', { ...grant, publicKey: undefined })).rejects.toThrow();
  await keys.dismissGrant('b1', 'g2');
  expect(backend.grants.find((item) => item.grantId === 'g2')?.status).toBe('dismissed');
  expect(incomingGrants(keys.view('b1'))).toEqual([]);
});

test('a grant this device waits for unlocks on the next re-check when the push never arrives', async () => {
  const backend = fakeBackend();
  const { keys } = setup(backend);
  await keys.refresh('b1', true);
  await keys.requestGrant('b1');
  const unlocked = jest.fn();
  keys.onUnlocked(unlocked);
  jest.useFakeTimers();
  try {
    const stop = keys.watchGrant('b1');
    // The other device fulfilled it; no update frame reached this one.
    backend.grants[0].status = 'fulfilled';
    await jest.advanceTimersByTimeAsync(GRANT_WATCH_MS);
    expect(unlocked).toHaveBeenCalledWith('b1', undefined);
    expect(grantPending(keys.view('b1'))).toBe(false);
    const reads = backend.calls.length;
    await jest.advanceTimersByTimeAsync(GRANT_WATCH_MS * 3);
    // Nothing is waited for any more: no further reads.
    expect(backend.calls.length).toBe(reads);
    stop();
  } finally {
    jest.useRealTimers();
  }
});

test('revoking another device and restoring it update the view from the answer', async () => {
  const { keys, backend } = setup();
  await keys.refresh('b1', true);
  backend.addDevice('rid-tablet', 'dev_tablet');
  await keys.refresh('b1');
  const revoked = await keys.revokeRecipient('b1', 'rid-tablet');
  expect(revoked.revokedDevices).toEqual([{ deviceId: 'dev_tablet', revokedAt: '2026-01-01T00:00:00Z' }]);
  expect(keys.view('b1').state?.recipients.find((item) => item.rid === 'rid-tablet')?.revokedAt).toBeTruthy();
  expect(keys.view('b1').accessRevoked).toBe(false);

  await keys.restoreDevice('b1', 'dev_tablet');
  expect(keys.view('b1').state?.revokedDevices).toEqual([]);
  expect(backend.calls).toEqual(expect.arrayContaining(['history.recipient.revoke', 'history.device.restore']));
});

/** A cache that records what it is told to wipe; wraps pass through. */
const recordingCache = () => {
  const forgotten: string[] = [];
  return { forgotten, cache: { forgetBackend: async (id: string) => { forgotten.push(id); }, wrapsFetcher: (_id: string, fetch: HistoryWrapsFetcher) => fetch } };
};

test('the cached history goes when this device is revoked, re-keyed or the backend removed', async () => {
  const revoked = setup(fakeBackend({ myAccess: 'revoked' }));
  const one = recordingCache();
  revoked.keys.setCache(one.cache);
  await revoked.keys.refresh('b1', true);
  expect(one.forgotten).toContain('b1');

  const first = setup();
  await first.keys.refresh('b1', true);
  const rekeyed = setup(fakeBackend({ revokedRids: [first.keys.view('b1').localRid ?? ''] }));
  const two = recordingCache();
  rekeyed.keys.setCache(two.cache);
  rekeyed.secretData.set('todex.historySeed.v1.b1', first.secretData.get('todex.historySeed.v1.b1') ?? '');
  await rekeyed.keys.refresh('b1', true);
  expect(two.forgotten).toContain('b1');

  const removed = setup();
  const three = recordingCache();
  removed.keys.setCache(three.cache);
  await removed.keys.refresh('b1', true);
  expect(three.forgotten).toEqual([]);
  await removed.remove('b1');
  expect(three.forgotten).toEqual(['b1']);
});

test('after a restart the saved seed is derived once, for the decryptor and the public key alike', async () => {
  const first = setup();
  await first.keys.refresh('b1', true);
  const { keys, secretData, backend } = setup(fakeBackend());
  secretData.set('todex.historySeed.v1.b1', first.secretData.get('todex.historySeed.v1.b1') ?? '');
  derivations.mockClear();
  await keys.refresh('b1', true);
  expect(derivations).toHaveBeenCalledTimes(1);
  expect(keys.view('b1').localRid).toBe(first.keys.view('b1').localRid);
  expect(keys.view('b1').localRid).toBe(backend.rid());
});

test('a reconnect does not derive the device key again; a new seed does', async () => {
  const { keys, secretData, open } = setup();
  open();
  await keys.refresh('b1', true);
  const rid = keys.view('b1').localRid;
  derivations.mockClear();
  await keys.refresh('b1', true);
  expect(derivations).not.toHaveBeenCalled();
  expect(keys.view('b1').localRid).toBe(rid);

  // Another seed (restored from elsewhere): derived afresh, another rid.
  secretData.set('todex.historySeed.v1.b1', encodeBase64Url(new Uint8Array(32).fill(7)));
  await keys.refresh('b1', true);
  expect(derivations).toHaveBeenCalled();
  expect(keys.view('b1').localRid).not.toBe(rid);
});

const SEED = 'todex.historySeed.v1.b1';

test('a damaged seed offers a reset, which registers a new key and wipes the cache', async () => {
  const { keys, backend, secretData } = setup();
  const cached = recordingCache();
  keys.setCache(cached.cache);
  await keys.refresh('b1', true);
  const oldRid = keys.view('b1').localRid ?? '';
  secretData.set(SEED, 'AAAA');
  await keys.refresh('b1', true);
  expect(keys.view('b1').keyErrorKind).toBe('corrupt');
  expect(canResetKey(keys.view('b1'))).toBe(true);

  await keys.resetDeviceKey('b1');
  const view = keys.view('b1');
  expect(view.keyError).toBeUndefined();
  expect(view.localRid).toBeDefined();
  expect(view.localRid).not.toBe(oldRid);
  expect(backend.rid()).toBe(view.localRid);
  expect(secretData.get(SEED)).not.toBe('AAAA');
  expect(cached.forgotten).toContain('b1');
  // Device auth revoked the old key when the new one registered: no explicit revoke, no block.
  expect(backend.recipients.find((item) => item.rid === oldRid)?.revokedAt).toBeTruthy();
  expect(backend.calls).not.toContain('history.recipient.revoke');
});

test('without device auth the reset revokes the old key itself', async () => {
  const { keys, backend, secretData } = setup(fakeBackend({ deviceId: 'local' }));
  await keys.refresh('b1', true);
  const oldRid = keys.view('b1').localRid ?? '';
  secretData.set(SEED, encodeBase64Url(new Uint8Array(12)));
  await keys.refresh('b1', true);
  expect(canResetKey(keys.view('b1'))).toBe(true);
  await keys.resetDeviceKey('b1');
  expect(keys.view('b1').localRid).not.toBe(oldRid);
  expect(backend.recipients.find((item) => item.rid === oldRid)?.revokedAt).toBeTruthy();
  expect(backend.recipients.find((item) => item.rid === keys.view('b1').localRid)?.revokedAt).toBeNull();
  expect(backend.revokedDevices).toEqual([]);
});

test('a lost seed of a registered key is reported instead of silently replaced', async () => {
  const { keys, backend, secretData } = setup();
  await keys.refresh('b1', true);
  secretData.delete(SEED);
  await keys.refresh('b1', true);
  expect(keys.view('b1').keyErrorKind).toBe('missing');
  expect(canResetKey(keys.view('b1'))).toBe(true);
  expect(backend.calls.filter((call) => call === 'history.recipient.register')).toHaveLength(1);
  expect(secretData.has(SEED)).toBe(false);
});

test('a revoked device does not reset its key', async () => {
  const { keys, backend, secretData } = setup(fakeBackend({ myAccess: 'revoked' }));
  secretData.set(SEED, 'AAAA');
  await keys.refresh('b1', true);
  expect(canResetKey(keys.view('b1'))).toBe(false);
  await expect(keys.resetDeviceKey('b1')).rejects.toThrow();
  expect(secretData.get(SEED)).toBe('AAAA');
  expect(backend.calls).not.toContain('history.recipient.register');
});

test('a failed request offers no reset and keeps the key', async () => {
  let failing = true;
  const { keys, secretData } = setup(fakeBackend({ registerError: () => (failing ? new Error('socket closed') : null) }));
  await keys.refresh('b1', true);
  expect(keys.view('b1').keyError).toBe('socket closed');
  expect(keys.view('b1').keyErrorKind).toBe('other');
  expect(canResetKey(keys.view('b1'))).toBe(false);
  failing = false;
  await keys.refresh('b1', true);
  expect(keys.view('b1').keyError).toBeUndefined();
  expect(secretData.has(SEED)).toBe(true);
});

test('a locked keychain is a storage failure, not a lost key', async () => {
  const backend = fakeBackend();
  const status = createStore<LinkStatus>({ ...INITIAL_LINK_STATUS, phase: 'open', version: { name: 'todex-agentd', version: '1', deployment: 'host', pathMappings: [], historyEncryption: 1 } });
  const link: LinkHandle = { id: 'b1', status, request: backend.handle, api: () => null, fetch: async () => ({ status: 404, headers: {}, body: new Uint8Array() }) };
  const secrets: SecretStore = { get: async () => { throw new Error('User interaction is not allowed'); }, set: async () => undefined, remove: async () => undefined };
  const kv: KeyValueStore = { getJson: async () => null, setJson: async () => undefined, remove: async () => undefined };
  const keys = new HistoryKeys({ link: () => link, listen: () => () => undefined }, { secrets, kv });
  await keys.refresh('b1', true);
  expect(keys.view('b1').keyErrorKind).toBe('storage');
  expect(canResetKey(keys.view('b1'))).toBe(false);
  expect(backend.calls).not.toContain('history.recipient.register');
});

test('a backend-group node gets its group seed back instead of a random one', async () => {
  const { keys, secretData } = setup();
  const groupSeed = new Uint8Array(32).fill(9);
  keys.setGroupSeedSource(async (backendId) => (backendId === 'b1' ? groupSeed.slice() : null));
  await keys.refresh('b1', true);
  expect(secretData.get(SEED)).toBe(encodeBase64Url(groupSeed));
  const groupRid = keys.view('b1').localRid;
  secretData.set(SEED, 'AAAA');
  await keys.refresh('b1', true);
  expect(canResetKey(keys.view('b1'))).toBe(true);
  await keys.resetDeviceKey('b1');
  expect(secretData.get(SEED)).toBe(encodeBase64Url(groupSeed));
  expect(keys.view('b1').localRid).toBe(groupRid);
  expect(keys.view('b1').keyError).toBeUndefined();
});

test('a group member\'s grant is fulfilled without asking only for the key the roster lists', async () => {
  const backend = fakeBackend();
  const { keys } = setup(backend);
  const otherKey = encodeBase64Url(historyRecipientKeyPairFromSeed(new Uint8Array(32).fill(8)).publicKey);
  keys.setAutoGrantDevices(() => new Map([['dev_laptop', otherKey]]));
  await keys.refresh('b1', true);
  askFromOther(backend);
  await keys.refresh('b1');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(backend.fulfilled).toEqual([]);
  await expect(keys.authorizeDevice('b1', 'dev_laptop', otherKey)).rejects.toThrow();
  expect(backend.fulfilled).toEqual([]);

  keys.setAutoGrantDevices(() => new Map([['dev_laptop', otherDevice]]));
  await keys.refresh('b1');
  for (let round = 0; round < 10; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  expect(backend.fulfilled).toEqual([expect.objectContaining({ grantId: 'g2', complete: true })]);
});
