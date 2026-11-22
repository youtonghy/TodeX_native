import { ed25519 } from '@noble/curves/ed25519.js';
import { decodeBase64Url, deviceIdForPublicKey, encodeBase64Url } from '@todex/protocol/deviceAuth';
import type { DevicePairingRequest, DevicePairingResult } from '@todex/protocol/devicePairing';
import { historyRecipientKeyPairFromSeed } from '@todex/protocol/historyCrypto';
import {
  MESH_NODE_INFO_DOMAIN,
  appendMeshRoster,
  meshChainWins,
  meshDeviceMember,
  meshNodeIdForPublicKey,
  meshRelayExpiry,
  signMeshDoc,
  verifyMeshChain,
  type MeshChain,
  type MeshJoinRequest,
  type MeshSignedDoc,
} from '@todex/protocol/mesh';
import type { KeyValueStore, SecretStore } from '../platform/storage';
import { BackendStore } from './backends';
import { ProtocolCommandError } from './commands';
import { INITIAL_LINK_STATUS, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import { MeshGroups, type MeshGroupsDeps, type MeshNotice } from './meshGroups';
import { createStore } from './store';

function memoryStorage() {
  const kvData = new Map<string, unknown>();
  const secretData = new Map<string, string>();
  const kv: KeyValueStore = {
    getJson: async (key) => (kvData.has(key) ? structuredClone(kvData.get(key)) : null),
    setJson: async (key, value) => { kvData.set(key, structuredClone(value)); },
    remove: async (key) => { kvData.delete(key); },
  };
  const secrets: SecretStore = {
    get: async (key) => secretData.get(key) ?? null,
    set: async (key, value) => { secretData.set(key, value); },
    remove: async (key) => { secretData.delete(key); },
  };
  return { kv, secrets, secretData };
}

const seed = (byte: number) => new Uint8Array(32).fill(byte);

/** A group node as the backend runs it: the fork rule, node info, join requests and presence. */
function fakeNode(byte: number) {
  const publicKey = ed25519.getPublicKey(seed(byte));
  const nodeId = meshNodeIdForPublicKey(publicKey);
  let chain: MeshChain | null = null;
  const joins: MeshJoinRequest[] = [];
  const calls: string[] = [];
  const info = (urls: string[]) => signMeshDoc(MESH_NODE_INFO_DOMAIN, {
    type: 'todex.mesh.node-info', v: 1, nodeId, publicKey: encodeBase64Url(publicKey), seq: 1, name: `node ${byte}`,
    transportProtocol: 'x25519', transportPublicKey: encodeBase64Url(seed(byte + 1)), urls, signedAt: 1,
  }, seed(byte));
  let urls = [`http://10.0.0.${byte}:7345`];
  const node = {
    nodeId,
    publicKey: encodeBase64Url(publicKey),
    calls,
    joins,
    get chain() { return chain; },
    setUrls(next: string[]) { urls = next; },
    info: () => info(urls),
    async handle(type: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
      calls.push(type);
      if (type === 'mesh.state.get') {
        return { nodeId, nodeInfo: info(urls), groups: chain ? [{ groupId: chain.groupId, chain: chain.docs, nodeInfos: [] }] : [] };
      }
      if (type === 'mesh.node.get') return { nodeId, nodePublicKey: encodeBase64Url(publicKey), nodeInfo: info(urls), groups: [] };
      if (type === 'mesh.state.push' || type === 'mesh.join.approve') {
        const next = verifyMeshChain(payload.chain as MeshSignedDoc[]);
        if (!chain || meshChainWins(next, chain)) chain = next;
        if (type === 'mesh.join.approve') joins.splice(0, joins.length);
        return { groupId: next.groupId, version: next.head.version };
      }
      if (type === 'mesh.join.list') return { requests: joins };
      if (type === 'mesh.presence.get') return { nodeId, connected: [], lastSeen: {} };
      throw new ProtocolCommandError(`[UNSUPPORTED] ${type}`, 'rejected', 'x', 'UNSUPPORTED');
    },
  };
  return node;
}

type FakeNode = ReturnType<typeof fakeNode>;

function setup() {
  const storage = memoryStorage();
  const backends = new BackendStore({ kv: storage.kv, secrets: storage.secrets });
  const statuses = createStore<Record<string, LinkStatus>>({});
  const listeners = new Set<LinkEvents>();
  const nodesByUrl = new Map<string, FakeNode>();
  const handleFor = (id: string): LinkHandle | undefined => {
    const profile = backends.profile(id);
    if (!profile) return undefined;
    const base = profile.serverUrl.replace(/\/v2\/mesh\/relay\/.*$/, '');
    const node = nodesByUrl.get(base);
    if (!node) return undefined;
    return {
      id,
      status: createStore(statuses.get()[id] ?? INITIAL_LINK_STATUS),
      request: (type, payload) => node.handle(type, payload),
      api: () => null,
      fetch: () => Promise.reject(new Error('no REST')),
    };
  };
  const installed = new Map<string, string>();
  const pairing = { result: null as DevicePairingResult | null };
  const deps: MeshGroupsDeps = {
    backends,
    links: {
      statuses,
      link: handleFor,
      listen: (events) => { listeners.add(events); return () => { listeners.delete(events); }; },
      connect: () => undefined,
    },
    history: {
      setAutoGrantDevices: () => undefined,
      authorizeDevice: async () => undefined,
      installSeed: async (backendId, value) => { installed.set(backendId, encodeBase64Url(value)); },
    },
    storage,
    begin: async (serverUrl) => {
      const request: DevicePairingRequest = {
        requestId: 'r', verificationCode: 'ABCDE-12345', transportFingerprint: 'x', expiresAt: Date.now() + 60_000, pollIntervalMs: 10,
        poll: async () => {
          if (!pairing.result) throw new Error(`no pairing result for ${serverUrl}`);
          return pairing.result;
        },
        cancel: async () => undefined,
      };
      return request;
    },
    deviceName: () => 'Pixel 9',
    fetchImpl: (async () => new Response('', { status: 503 })) as typeof fetch,
    now: () => clock.now,
    setInterval: () => 0,
    clearInterval: () => undefined,
  };
  const clock = { now: 1_000_000 };
  const mesh = new MeshGroups(deps);
  const notices: MeshNotice[] = [];
  mesh.onNotice((notice) => notices.push(notice));
  /** Marks a profile's link open (or another phase) and tells the listeners. */
  const setPhase = (id: string, phase: LinkStatus['phase']) => {
    statuses.set((current) => ({ ...current, [id]: { ...INITIAL_LINK_STATUS, phase, version: phase === 'open' ? { name: 'todex-agentd', version: '1', deployment: 'host', pathMappings: [], mesh: 1 } : null } }));
    const handle = handleFor(id);
    if (phase === 'open' && handle) listeners.forEach((listener) => listener.onOpen?.(handle));
  };
  return { mesh, backends, storage, nodesByUrl, pairing, installed, setPhase, clock, notices };
}

async function flush() {
  for (let round = 0; round < 20; round += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('MeshGroups', () => {
  it('creates a group, adds a backend with its join code, and pins the node before it connects', async () => {
    const env = setup();
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId, recoveryWords } = await env.mesh.createGroup('Home');
    expect(recoveryWords).toHaveLength(24);
    const node = fakeNode(9);
    env.nodesByUrl.set('http://10.0.0.9:7345', node);
    env.pairing.result = {
      status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
      mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey },
    };
    await env.mesh.addBackendWithCode(groupId, 'http://10.0.0.9:7345', 'ABCD-EFGH-IJKL-MNOP');
    const profile = env.backends.profiles.find((item) => item.mesh?.nodeId === node.nodeId);
    expect(profile?.mesh).toEqual({ groupId, nodeId: node.nodeId });
    expect(profile?.transportVerified).toBe(true);
    // The group's history key was stored under the new profile first.
    expect(env.installed.has(profile?.id ?? '')).toBe(true);
    const [view] = env.mesh.views({});
    expect(view.members.map((member) => member.kind)).toEqual(['device', 'node']);
    // Its first connect hands the node the roster that lists it.
    env.setPhase(profile?.id ?? '', 'open');
    await flush();
    expect(node.chain?.head.members.some((member) => member.id === node.nodeId)).toBe(true);
  });

  it('lists a join request once, and approving it adds the device to the roster', async () => {
    const env = setup();
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId } = await env.mesh.createGroup('Home');
    const node = fakeNode(9);
    env.nodesByUrl.set('http://10.0.0.9:7345', node);
    env.pairing.result = {
      status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
      mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey },
    };
    await env.mesh.addBackendWithCode(groupId, 'http://10.0.0.9:7345', 'ABCD-EFGH-IJKL-MNOP');
    const profileId = env.backends.profiles[0].id;
    const joiner = ed25519.getPublicKey(seed(5));
    const member = meshDeviceMember({ publicKey: joiner, name: 'iPad', historyKey: historyRecipientKeyPairFromSeed(seed(5)).publicKey });
    node.joins.push({
      requestId: 'join-1', groupId, verificationCode: 'ABCDE-12345', deviceName: 'iPad', deviceId: deviceIdForPublicKey(joiner),
      devicePublicKey: member.publicKey, historyKey: member.historyKey ?? '', peerAddress: '10.0.0.5', expiresAt: env.clock.now + 60_000,
    });
    env.setPhase(profileId, 'open');
    await flush();
    await env.mesh.syncProfile(profileId);
    expect(env.notices.filter((notice) => notice.kind === 'joinRequested')).toHaveLength(1);
    const [request] = env.mesh.joinViews();
    expect(request.groupName).toBe('Home');
    await env.mesh.approveJoin(request);
    expect(node.chain?.head.members.some((item) => item.id === member.id)).toBe(true);
    expect(env.mesh.autoGrantDeviceIds(profileId).has(member.id)).toBe(true);
    expect(env.mesh.joinViews()).toHaveLength(0);
  });

  it('forgets a group whose roster no longer lists this device', async () => {
    const env = setup();
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId } = await env.mesh.createGroup('Home');
    const node = fakeNode(9);
    env.nodesByUrl.set('http://10.0.0.9:7345', node);
    env.pairing.result = {
      status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
      mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey },
    };
    await env.mesh.addBackendWithCode(groupId, 'http://10.0.0.9:7345', 'ABCD-EFGH-IJKL-MNOP');
    // Another device (not this one) takes over and removes this one.
    const other = meshDeviceMember({ publicKey: ed25519.getPublicKey(seed(6)), name: 'Mac', historyKey: historyRecipientKeyPairFromSeed(seed(6)).publicKey });
    const secret = env.storage.secretData.get(`todex.meshDevice.v1.${groupId}`) ?? '';
    const stored = verifyMeshChain(env.mesh.state.get().groups[0].chain);
    const withOther = verifyMeshChain(appendMeshRoster(stored, { signerSecretKey: decodeBase64Url(secret), members: [...stored.head.members, other] }));
    const without = appendMeshRoster(withOther, { signerSecretKey: seed(6), members: withOther.head.members.filter((item) => item.kind === 'node' || item.id === other.id) });
    await node.handle('mesh.state.push', { chain: without });
    const profileId = env.backends.profiles[0].id;
    env.setPhase(profileId, 'open');
    await flush();
    expect(env.mesh.state.get().groups).toHaveLength(0);
    expect(env.backends.profiles.some((item) => item.mesh)).toBe(false);
    expect(env.notices.some((notice) => notice.kind === 'removed')).toBe(true);
    expect(env.storage.secretData.has(`todex.meshDevice.v1.${groupId}`)).toBe(false);
  });

  it('tries the next address, then reaches the node through another node of the group', async () => {
    const env = setup();
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId } = await env.mesh.createGroup('Home');
    const relay = fakeNode(8);
    const target = fakeNode(9);
    env.nodesByUrl.set('http://10.0.0.8:7345', relay);
    env.nodesByUrl.set('http://10.0.0.9:7345', target);
    for (const node of [relay, target]) {
      env.pairing.result = {
        status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
        mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey },
      };
      await env.mesh.addBackendWithCode(groupId, `http://10.0.0.${node === relay ? 8 : 9}:7345`, 'ABCD-EFGH-IJKL-MNOP');
    }
    const relayProfile = env.backends.profiles.find((item) => item.mesh?.nodeId === relay.nodeId);
    const targetProfile = env.backends.profiles.find((item) => item.mesh?.nodeId === target.nodeId);
    env.setPhase(relayProfile?.id ?? '', 'open');
    await flush();
    // The target's info names a second address.
    target.setUrls(['http://10.0.0.9:7345', 'http://192.168.9.9:7345']);
    env.setPhase(targetProfile?.id ?? '', 'open');
    await flush();
    const pinned = env.backends.profile(targetProfile?.id ?? '')?.encryptionPublicKey;
    env.setPhase(targetProfile?.id ?? '', 'error');
    const check = () => env.mesh.checkReachability();
    await check();
    env.clock.now += 16_000;
    await check();
    expect(env.backends.profile(targetProfile?.id ?? '')?.serverUrl).toBe('http://192.168.9.9:7345');
    env.clock.now += 16_000;
    await check();
    const relayed = env.backends.profile(targetProfile?.id ?? '');
    expect(relayed?.mesh?.via).toBe(relay.nodeId);
    expect(relayed?.serverUrl.startsWith(`http://10.0.0.8:7345/v2/mesh/relay/${target.nodeId}/`)).toBe(true);
    expect(meshRelayExpiry(relayed?.serverUrl ?? '')).toBeGreaterThan(env.clock.now);
    // The pin stays the target's own key.
    expect(relayed?.encryptionPublicKey).toBe(pinned);
    // Turned off, this device never relays.
    env.mesh.setRelayEnabled(false);
    expect(env.mesh.state.get().relay).toBe(false);
  });

  it('leaves an address whose attempt hangs for one not tried yet, and then waits', async () => {
    const env = setup();
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId } = await env.mesh.createGroup('Home');
    const relay = fakeNode(8);
    const target = fakeNode(9);
    env.nodesByUrl.set('http://10.0.0.8:7345', relay);
    env.nodesByUrl.set('http://10.0.0.9:7345', target);
    for (const node of [relay, target]) {
      env.pairing.result = {
        status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
        mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey },
      };
      await env.mesh.addBackendWithCode(groupId, `http://10.0.0.${node === relay ? 8 : 9}:7345`, 'ABCD-EFGH-IJKL-MNOP');
    }
    const relayProfile = env.backends.profiles.find((item) => item.mesh?.nodeId === relay.nodeId);
    const targetId = env.backends.profiles.find((item) => item.mesh?.nodeId === target.nodeId)?.id ?? '';
    env.setPhase(relayProfile?.id ?? '', 'open');
    await flush();
    target.setUrls(['http://10.0.0.9:7345', 'http://192.168.9.9:7345']);
    env.setPhase(targetId, 'open');
    await flush();
    // The address stops answering: the attempt stays connecting.
    env.setPhase(targetId, 'connecting');
    const check = () => env.mesh.checkReachability();
    await check();
    env.clock.now += 16_000;
    await check();
    expect(env.backends.profile(targetId)?.serverUrl).toBe('http://192.168.9.9:7345');
    // No address is left untried: the running attempt is not cut short for
    // the relay, which only takes over once it failed.
    env.setPhase(targetId, 'connecting');
    env.clock.now += 16_000;
    await check();
    expect(env.backends.profile(targetId)?.serverUrl).toBe('http://192.168.9.9:7345');
    expect(env.backends.profile(targetId)?.mesh?.via).toBeUndefined();
    env.setPhase(targetId, 'error');
    await check();
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
  });

  it('names a node added with a code after itself and pins the address it was reached at', async () => {
    const env = setup();
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId } = await env.mesh.createGroup('Home');
    const node = fakeNode(9);
    env.nodesByUrl.set('http://203.0.113.9:7345', node);
    env.pairing.result = {
      status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
      mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey, nodeName: 'gs-dev' },
    };
    await env.mesh.addBackendWithCode(groupId, 'http://203.0.113.9:7345/', 'ABCD-EFGH-IJKL-MNOP');
    const [view] = env.mesh.views({});
    const member = view.members.find((item) => item.id === node.nodeId);
    expect(member?.name).toBe('gs-dev');
    expect(member?.addresses).toEqual(['http://203.0.113.9:7345']);
    expect(env.backends.profiles.find((item) => item.mesh?.nodeId === node.nodeId)?.name).toBe('gs-dev');
  });

  it('tries the next relay when one cannot reach the node, then starts over', async () => {
    const env = setup();
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId } = await env.mesh.createGroup('Home');
    const first = fakeNode(7);
    const second = fakeNode(8);
    const target = fakeNode(9);
    const nodes = [[first, 7], [second, 8], [target, 9]] as const;
    for (const [node, host] of nodes) {
      env.nodesByUrl.set(`http://10.0.0.${host}:7345`, node);
      env.pairing.result = {
        status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
        mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey },
      };
      await env.mesh.addBackendWithCode(groupId, `http://10.0.0.${host}:7345`, 'ABCD-EFGH-IJKL-MNOP');
    }
    const idOf = (nodeId: string) => env.backends.profiles.find((item) => item.mesh?.nodeId === nodeId)?.id ?? '';
    env.setPhase(idOf(first.nodeId), 'open');
    env.setPhase(idOf(second.nodeId), 'open');
    env.setPhase(idOf(target.nodeId), 'open');
    await flush();
    const targetId = idOf(target.nodeId);
    const check = () => env.mesh.checkReachability();
    // The only address fails: the first relay takes over.
    env.setPhase(targetId, 'error');
    await check();
    env.clock.now += 16_000;
    await check();
    const firstVia = env.backends.profile(targetId)?.mesh?.via;
    expect([first.nodeId, second.nodeId]).toContain(firstVia);
    // That relay cannot reach it: the other relay, not the same one again.
    env.setPhase(targetId, 'error');
    env.clock.now += 16_000;
    await check();
    const secondVia = env.backends.profile(targetId)?.mesh?.via;
    expect(secondVia).toBeDefined();
    expect(secondVia).not.toBe(firstVia);
    // Neither relay reaches it: back to its own address.
    env.setPhase(targetId, 'error');
    env.clock.now += 16_000;
    await check();
    expect(env.backends.profile(targetId)?.mesh?.via).toBeUndefined();
    expect(env.backends.profile(targetId)?.serverUrl).toBe('http://10.0.0.9:7345');
  });

  it('keeps one profile per node, named as the roster names it', async () => {
    const env = setup();
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId } = await env.mesh.createGroup('Home');
    const node = fakeNode(9);
    env.nodesByUrl.set('http://10.0.0.9:7345', node);
    env.pairing.result = {
      status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
      mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey, nodeName: 'nas' },
    };
    await env.mesh.addBackendWithCode(groupId, 'http://10.0.0.9:7345', 'ABCD-EFGH-IJKL-MNOP');
    // Adding the node again keeps its one profile.
    await env.mesh.addBackendWithCode(groupId, 'http://10.0.0.9:7345', 'ABCD-EFGH-IJKL-MNOP');
    const ofNode = () => env.backends.profiles.filter((item) => item.mesh?.nodeId === node.nodeId);
    expect(ofNode()).toHaveLength(1);
    const kept = ofNode()[0];
    // A second profile for the node (older builds raced to create one) goes,
    // and a profile named otherwise takes the roster's name.
    env.clock.now += 1_000;
    await env.backends.addMeshNode({
      id: 'backend-duplicate', name: '10.0.0.9', serverUrl: 'http://10.0.0.9:7345', mesh: { groupId, nodeId: node.nodeId },
      credentials: { deviceSecret: kept.deviceSecret, encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA', transportVerified: true },
    });
    await env.backends.update(kept.id, { name: 'renamed' });
    await flush();
    expect(ofNode().map((item) => item.id)).toEqual([kept.id]);
    expect(ofNode()[0].name).toBe('nas');
  });
});
