import { decodeBase64Url, encodeBase64Url } from '@todex/protocol/deviceAuth';
import { historyRecipientId, historyRecipientKeyPairFromSeed } from '@todex/protocol/historyCrypto';
import type { KeyValueStore, SecretStore } from '../platform/storage';
import { ProtocolCommandError } from './commands';
import { HistoryKeys, grantPending, recoveryMissing } from './historyKeys';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import { createStore } from './store';

type Recipient = { rid: string; kind: 'device' | 'recovery'; deviceId: string | null; publicKey: string; addedAt: string; revokedAt: string | null };

/** The backend side of the §7 commands this test needs. */
function fakeBackend(options: { revokedRids?: string[]; myAccess?: 'active' | 'unregistered' | 'revoked' } = {}) {
  const recipients: Recipient[] = [];
  const grants: { grantId: string; rid: string; deviceId: string; requestedAt: string; status: string }[] = [];
  const calls: string[] = [];
  let myRid: string | undefined;
  const handle = async (type: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    calls.push(type);
    if (type === 'history.encryption.get') {
      return { mode: 'e2e', epoch: 1, recipients, ...(myRid ? { myRid } : {}), grants, myAccess: options.myAccess ?? (myRid ? 'active' : 'unregistered'), revokedDevices: [] };
    }
    const publicKey = String(payload.publicKey ?? '');
    const rid = publicKey ? encodeBase64Url(historyRecipientId(decodeBase64Url(publicKey))) : '';
    if (type === 'history.recipient.register') {
      if (options.revokedRids?.includes(rid)) throw new ProtocolCommandError('[CONFLICT] revoked', 'rejected', 'r', 'CONFLICT');
      recipients.push({ rid, kind: 'device', deviceId: 'dev_phone', publicKey, addedAt: '', revokedAt: null });
      myRid = rid;
      return {};
    }
    if (type === 'history.recovery.set') {
      recipients.push({ rid, kind: 'recovery', deviceId: null, publicKey, addedAt: '', revokedAt: null });
      return {};
    }
    if (type === 'history.grant.request') {
      grants.push({ grantId: 'g1', rid: myRid ?? '', deviceId: 'dev_phone', requestedAt: '', status: 'pending' });
      return { grantId: 'g1' };
    }
    throw new Error(`unexpected ${type}`);
  };
  return { handle, calls, recipients, rid: () => myRid };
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
  const kv: KeyValueStore = { getJson: async () => null, setJson: async () => undefined, remove: async () => undefined };
  const keys = new HistoryKeys({ link: (id) => (id === 'b1' ? link : undefined), listen: (listener) => { events = listener; return () => undefined; } }, { secrets, kv });
  let removed: (id: string) => Promise<void> = async () => undefined;
  keys.attach({ onRemoved: (listener) => { removed = listener; return () => undefined; } });
  return { keys, backend, secretData, open: () => events.onOpen?.(link), remove: (id: string) => removed(id) };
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
