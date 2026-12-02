import { ed25519 } from '@noble/curves/ed25519.js';
import { decodeBase64Url, deviceIdForPublicKey, encodeBase64Url } from '@todex/protocol/deviceAuth';
import type { DevicePairingRequest, DevicePairingResult } from '@todex/protocol/devicePairing';
import { historyRecipientKeyPairFromSeed } from '@todex/protocol/historyCrypto';
import {
  MESH_NODE_INFO_DOMAIN,
  appendMeshRoster,
  meshChainHead,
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
import { isValidMemberName, MeshGroups, type MeshGroupsDeps, type MeshNotice } from './meshGroups';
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
    /** Runs once before the next push is applied (another device's change arriving first). */
    beforePush: null as (() => void) | null,
    /** Every chain this node held, the dropped group as null. */
    history: [] as (MeshChain | null)[],
    get chain() { return chain; },
    setChain(next: MeshChain | null) { chain = next; },
    setUrls(next: string[]) { urls = next; },
    info: () => info(urls),
    async handle(type: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
      calls.push(type);
      if (type === 'mesh.state.get') {
        return { nodeId, nodeInfo: info(urls), groups: chain ? [{ groupId: chain.groupId, chain: chain.docs, nodeInfos: [] }] : [] };
      }
      if (type === 'mesh.node.get') return { nodeId, nodePublicKey: encodeBase64Url(publicKey), nodeInfo: info(urls), groups: [] };
      if (type === 'mesh.state.push' || type === 'mesh.join.approve') {
        const hook = node.beforePush;
        node.beforePush = null;
        hook?.();
        const next = verifyMeshChain(payload.chain as MeshSignedDoc[]);
        if (!chain || meshChainWins(next, chain)) {
          // A roster that no longer lists this node removes it from the group.
          const kept = next.head.members.some((member) => member.id === nodeId);
          chain = kept ? next : null;
          node.history.push(chain);
          if (!kept) return { groupId: next.groupId, version: next.head.version, head: meshChainHead(next), changed: true };
        }
        if (type === 'mesh.join.approve') joins.splice(0, joins.length);
        return { groupId: next.groupId, version: next.head.version, head: chain ? meshChainHead(chain) : '', changed: chain === next };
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
    // A relayed link reaches the target its address names, not the relay.
    const relayed = /\/v2\/mesh\/relay\/([^/]+)\//.exec(profile.serverUrl);
    const node = relayed
      ? [...nodesByUrl.values()].find((item) => item.nodeId === decodeURIComponent(relayed[1]))
      : nodesByUrl.get(profile.serverUrl);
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
  /** Who answers `/v2/version` where, and how slowly (real ms); relays reach the targets in `relayable`. */
  const net = new Map<string, { nodeId: string; delayMs?: number }>();
  const relayable = new Set<string>();
  /** Every URL probed, in order. */
  const probed: string[] = [];
  /** One-off checks the groups asked for, not yet run. */
  const timers: { callback: () => void; ms: number }[] = [];
  const fetchImpl = (async (input: string) => {
    const url = String(input);
    probed.push(url);
    const relay = /^(.*)\/v2\/mesh\/relay\/([^/]+)\/[^/]+\/v2\/version$/.exec(url);
    const base = relay ? relay[1] : url.replace(/\/v2\/version$/, '');
    const host = net.get(base);
    const answer = relay ? (host && relayable.has(decodeURIComponent(relay[2])) ? { nodeId: decodeURIComponent(relay[2]), delayMs: host.delayMs } : null) : host;
    if (!answer) throw new TypeError('unreachable');
    if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
    return new Response(JSON.stringify({ name: 'todex-agentd', nodeId: answer.nodeId }), { status: 200 });
  }) as unknown as typeof fetch;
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
      setGroupSeedSource: () => undefined,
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
    fetchImpl,
    now: () => clock.now,
    setInterval: () => 0,
    clearInterval: () => undefined,
    setTimeout: (callback, ms) => { timers.push({ callback, ms }); return timers.length; },
    clearTimeout: () => undefined,
  };
  const clock = { now: 1_000_000 };
  const mesh = new MeshGroups(deps);
  const notices: MeshNotice[] = [];
  mesh.onNotice((notice) => notices.push(notice));
  /** Marks a profile's link open (or another phase) and tells the listeners. */
  const setPhase = (id: string, phase: LinkStatus['phase'], version: { meshHub?: boolean } = {}) => {
    statuses.set((current) => ({ ...current, [id]: { ...INITIAL_LINK_STATUS, phase, version: phase === 'open' ? { name: 'todex-agentd', version: '1', deployment: 'host', pathMappings: [], mesh: 1, ...version } : null } }));
    const handle = handleFor(id);
    if (phase === 'open' && handle) listeners.forEach((listener) => listener.onOpen?.(handle));
  };
  return { mesh, backends, storage, nodesByUrl, pairing, installed, setPhase, clock, notices, net, relayable, probed, timers };
}

/** Lets probes with real delays finish. */
async function settle(ms = 250) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  await flush();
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

  it('makes a node a hub only once its backend says it can be one, and a hub always relays', async () => {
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
    const profileId = env.backends.profiles.find((item) => item.mesh?.nodeId === node.nodeId)?.id ?? '';
    const memberOf = (statuses: Record<string, LinkStatus>) => env.mesh.views(statuses)[0].members.find((member) => member.id === node.nodeId);
    const open = (meshHub?: boolean) => ({ [profileId]: { ...INITIAL_LINK_STATUS, phase: 'open' as const, version: { name: 'todex-agentd', version: '1', deployment: 'host' as const, pathMappings: [], mesh: 1, ...(meshHub ? { meshHub } : {}) } } });
    // An older backend cannot be a hub; one that reports meshHub can.
    env.setPhase(profileId, 'open');
    await flush();
    expect(memberOf(open())?.hubCapable).toBeUndefined();
    expect(memberOf(open(true))?.hubCapable).toBe(true);
    await env.mesh.updateNode(groupId, node.nodeId, { hub: true, relay: 'denied' });
    expect(memberOf(open())).toMatchObject({ hub: true, hubCapable: true });
    expect(memberOf(open())?.relay).toBeUndefined();
    // The node received the roster that makes it a hub.
    expect(node.chain?.head.members.find((member) => member.id === node.nodeId)?.hub).toBe(true);
    await env.mesh.updateNode(groupId, node.nodeId, { hub: false, relay: 'denied' });
    expect(memberOf(open())).toMatchObject({ relay: 'denied' });
    expect(memberOf(open())?.hub).toBeUndefined();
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
    expect(env.mesh.autoGrantRecipients(profileId).get(member.id) === member.historyKey).toBe(true);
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

  /** A group with a relay node R at 10.0.0.8 (open) and a target T added at 10.0.0.9. */
  async function relayAndTarget(env: ReturnType<typeof setup>) {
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
    const relayId = env.backends.profiles.find((item) => item.mesh?.nodeId === relay.nodeId)?.id ?? '';
    const targetId = env.backends.profiles.find((item) => item.mesh?.nodeId === target.nodeId)?.id ?? '';
    env.setPhase(relayId, 'open');
    env.setPhase(targetId, 'open');
    await flush();
    env.net.set('http://10.0.0.8:7345', { nodeId: relay.nodeId });
    return { relay, target, relayId, targetId };
  }

  it('races every path of a node that is not open and takes the first that answers as that node', async () => {
    const env = setup();
    const { relay, target, targetId } = await relayAndTarget(env);
    const pinned = env.backends.profile(targetId)?.encryptionPublicKey;
    // Its own address is gone; a second one answers as another node; R reaches it.
    target.setUrls(['http://10.0.0.9:7345', 'http://192.168.9.9:7345']);
    env.setPhase(targetId, 'open');
    await flush();
    env.net.set('http://192.168.9.9:7345', { nodeId: relay.nodeId });
    env.relayable.add(target.nodeId);
    env.setPhase(targetId, 'error');
    await env.mesh.checkReachability();
    // The link's own attempt gets two seconds first.
    expect(env.backends.profile(targetId)?.mesh?.via).toBeUndefined();
    env.clock.now += 2_000;
    await env.mesh.checkReachability();
    await settle();
    const relayed = env.backends.profile(targetId);
    expect(relayed?.mesh?.via).toBe(relay.nodeId);
    expect(relayed?.serverUrl.startsWith(`http://10.0.0.8:7345/v2/mesh/relay/${target.nodeId}/`)).toBe(true);
    expect(meshRelayExpiry(relayed?.serverUrl ?? '')).toBeGreaterThan(env.clock.now);
    // The pin stays the target's own key.
    expect(relayed?.encryptionPublicKey).toBe(pinned);
  });

  it('measures a node that opened through a relay at once, an open one once a minute, and keeps a cooldown', async () => {
    const env = setup();
    const { relay, target, targetId } = await relayAndTarget(env);
    // Reached through R (slow) while its own address answers fast again.
    env.relayable.add(target.nodeId);
    env.net.set('http://10.0.0.8:7345', { nodeId: relay.nodeId, delayMs: 150 });
    env.setPhase(targetId, 'error');
    await env.mesh.checkReachability();
    env.clock.now += 2_000;
    await env.mesh.checkReachability();
    await settle(400);
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
    env.setPhase(targetId, 'open');
    env.net.set('http://10.0.0.9:7345', { nodeId: target.nodeId, delayMs: 5 });
    // Open through the relay: measured at once, without waiting the minute.
    await env.mesh.checkReachability();
    await settle(400);
    const direct = env.backends.profile(targetId);
    expect(direct?.mesh?.via).toBeUndefined();
    expect(direct?.serverUrl).toBe('http://10.0.0.9:7345');
    // Open on its own address: within the minute nothing is measured.
    env.setPhase(targetId, 'open');
    env.net.set('http://10.0.0.9:7345', { nodeId: target.nodeId, delayMs: 200 });
    env.net.set('http://10.0.0.8:7345', { nodeId: relay.nodeId, delayMs: 5 });
    const probes = env.probed.length;
    await env.mesh.checkReachability();
    await settle(400);
    expect(env.probed.length).toBe(probes);
    // A minute on it is measured; the relay's median is not lower yet.
    env.clock.now += 60_000;
    await env.mesh.checkReachability();
    await settle(400);
    expect(env.probed.length).toBeGreaterThan(probes);
    expect(env.backends.profile(targetId)?.mesh?.via).toBeUndefined();
    // Two minutes after the last move, the clearly faster relay is taken.
    env.clock.now += 60_000;
    await env.mesh.checkReachability();
    await settle(400);
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
  });

  it('signs a relay ticket once and reuses it, until it is renewed', async () => {
    const env = setup();
    const { relay, target, targetId } = await relayAndTarget(env);
    env.relayable.add(target.nodeId);
    env.setPhase(targetId, 'error');
    await env.mesh.checkReachability();
    env.clock.now += 2_000;
    await env.mesh.checkReachability();
    await settle();
    const relayed = env.backends.profile(targetId)?.serverUrl ?? '';
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
    const ticketOf = (url: string) => /\/v2\/mesh\/relay\/[^/]+\/([^/]+)/.exec(url)?.[1];
    const ticket = ticketOf(relayed);
    expect(ticket).toBeTruthy();
    // Opened through the relay a minute later, it is measured: the probe
    // carries the same ticket (signing anew would name a later expiry).
    env.clock.now += 60_000;
    env.setPhase(targetId, 'open');
    const probes = env.probed.length;
    await env.mesh.checkReachability();
    await settle();
    // R is measured too (through T): only the probes towards T count.
    const relayProbes = env.probed.slice(probes).filter((url) => url.includes(`/v2/mesh/relay/${encodeURIComponent(target.nodeId)}/`));
    expect(relayProbes.length).toBeGreaterThan(0);
    expect(relayProbes.every((url) => ticketOf(url) === ticket)).toBe(true);
    expect(env.backends.profile(targetId)?.serverUrl).toBe(relayed);
    // Within the hour before it expires, the link moves to a fresh ticket.
    env.clock.now += 23.5 * 60 * 60 * 1000;
    await env.mesh.checkReachability();
    await settle();
    const renewed = env.backends.profile(targetId)?.serverUrl ?? '';
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
    expect(ticketOf(renewed)).not.toBe(ticket);
    expect(meshRelayExpiry(renewed)).toBeGreaterThan(meshRelayExpiry(relayed) ?? Infinity);
  });

  it('moves a node that is not open off a relay ticket that expired while the app was away', async () => {
    const env = setup();
    const { relay, target, targetId } = await relayAndTarget(env);
    env.relayable.add(target.nodeId);
    env.setPhase(targetId, 'error');
    await env.mesh.checkReachability();
    env.clock.now += 2_000;
    await env.mesh.checkReachability();
    await settle();
    const relayed = env.backends.profile(targetId)?.serverUrl ?? '';
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
    // Two days later the link never opened to renew it; the race still picks
    // the same relay, and the link must not reconnect with the expired ticket.
    env.clock.now += 48 * 60 * 60 * 1000;
    await env.mesh.checkReachability();
    env.clock.now += 2_000;
    await env.mesh.checkReachability();
    await settle();
    const renewed = env.backends.profile(targetId)?.serverUrl ?? '';
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
    expect(renewed).not.toBe(relayed);
    expect(meshRelayExpiry(renewed)).toBeGreaterThan(env.clock.now);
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

  it('checks a node again when its two seconds are up, not at the next round', async () => {
    const env = setup();
    const { relay, target, targetId } = await relayAndTarget(env);
    target.setUrls(['http://10.0.0.9:7345']);
    env.relayable.add(target.nodeId);
    env.timers.length = 0;
    env.setPhase(targetId, 'error');
    await env.mesh.checkReachability();
    expect(env.backends.profile(targetId)?.mesh?.via).toBeUndefined();
    // Seen not open: one check is asked for when the link's own attempt has had its moment.
    expect(env.timers.map((timer) => timer.ms)).toEqual([2_000]);
    // Still not open at the next round: no second check is asked for.
    await env.mesh.checkReachability();
    expect(env.timers).toHaveLength(1);
    env.clock.now += 2_000;
    env.timers[0].callback();
    await settle();
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
  });

  it('races again at once on retry, and leaves relays out when this device does not relay', async () => {
    const env = setup();
    const { relay, target, targetId } = await relayAndTarget(env);
    env.relayable.add(target.nodeId);
    env.mesh.setRelayEnabled(false);
    env.setPhase(targetId, 'error');
    env.mesh.retryNode(targetId);
    await settle();
    expect(env.backends.profile(targetId)?.serverUrl).toBe('http://10.0.0.9:7345');
    expect(env.backends.profile(targetId)?.mesh?.via).toBeUndefined();
    env.mesh.setRelayEnabled(true);
    // No waiting for the two seconds or the ten between races.
    env.mesh.retryNode(targetId);
    await settle();
    expect(env.backends.profile(targetId)?.mesh?.via).toBe(relay.nodeId);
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

test('a node name is 1 to 80 characters without control or bidirectional formatting ones', () => {
  expect(isValidMemberName('NAS')).toBe(true);
  expect(isValidMemberName('家里的 NAS')).toBe(true);
  expect(isValidMemberName('')).toBe(false);
  expect(isValidMemberName('a'.repeat(80))).toBe(true);
  expect(isValidMemberName('a'.repeat(81))).toBe(false);
  // Characters, not UTF-16 units.
  expect(isValidMemberName('😀'.repeat(80))).toBe(true);
  expect(isValidMemberName('tab\there')).toBe(false);
  expect(isValidMemberName('del\u007f')).toBe(false);
  expect(isValidMemberName('c1\u0085')).toBe(false);
  expect(isValidMemberName('rtl‮')).toBe(false);
  expect(isValidMemberName('iso⁦')).toBe(false);
});

describe('MeshGroups leaving a group', () => {
  /** A group with nodes at 10.0.0.<byte>, each synced once (holding the chain and its info stored here), then closed. */
  async function groupWithNodes(env: ReturnType<typeof setup>, bytes: number[]) {
    await env.backends.hydrate();
    env.mesh.attach();
    await flush();
    const { groupId } = await env.mesh.createGroup('Home');
    const nodes = bytes.map((byte) => fakeNode(byte));
    for (const [index, node] of nodes.entries()) {
      env.nodesByUrl.set(`http://10.0.0.${bytes[index]}:7345`, node);
      env.pairing.result = {
        status: 'approved', deviceId: 'dev_x', pin: { encryptionProtocol: 'x25519', encryptionPublicKey: 'AAAA' },
        mesh: { groupId, nodeId: node.nodeId, nodePublicKey: node.publicKey },
      };
      await env.mesh.addBackendWithCode(groupId, `http://10.0.0.${bytes[index]}:7345`, 'ABCD-EFGH-IJKL-MNOP');
    }
    const profileOf = (node: FakeNode) => env.backends.profiles.find((item) => item.mesh?.nodeId === node.nodeId);
    for (const node of nodes) {
      const id = profileOf(node)?.id ?? '';
      env.setPhase(id, 'open');
      await flush();
      await env.mesh.syncProfile(id);
    }
    for (const node of nodes) env.setPhase(profileOf(node)?.id ?? '', 'closed');
    const self = env.mesh.state.get().groups[0].deviceId;
    return { groupId, nodes, profileOf, self };
  }

  /** Another device (Mac, seed 6) joins the roster, as every node and this device see it. */
  async function addOtherDevice(env: ReturnType<typeof setup>, groupId: string, nodes: FakeNode[]) {
    const secret = env.storage.secretData.get(`todex.meshDevice.v1.${groupId}`) ?? '';
    const stored = verifyMeshChain(env.mesh.state.get().groups[0].chain);
    const other = meshDeviceMember({ publicKey: ed25519.getPublicKey(seed(6)), name: 'Mac', historyKey: historyRecipientKeyPairFromSeed(seed(6)).publicKey });
    const withOther = appendMeshRoster(stored, { signerSecretKey: decodeBase64Url(secret), members: [...stored.head.members, other] });
    for (const node of nodes) {
      await node.handle('mesh.state.push', { chain: withOther });
      const id = env.backends.profiles.find((item) => item.mesh?.nodeId === node.nodeId)?.id ?? '';
      env.setPhase(id, 'open');
      await flush();
      await env.mesh.syncProfile(id);
    }
    return { other, chain: verifyMeshChain(withOther) };
  }

  const leaving = (env: ReturnType<typeof setup>) => env.mesh.state.get().groups[0]?.leaving;

  it('keeps the group, the member key and every node pending when no node got the roster', async () => {
    const env = setup();
    const { groupId, nodes, profileOf } = await groupWithNodes(env, [8, 9]);
    await env.mesh.leaveGroup(groupId);
    expect(leaving(env)?.pendingNodes.sort()).toEqual(nodes.map((node) => node.nodeId).sort());
    expect(env.storage.secretData.has(`todex.meshDevice.v1.${groupId}`)).toBe(true);
    await flush();
    // The profiles stay to deliver it, hidden from lists, pickers and auto grants.
    expect(nodes.map((node) => profileOf(node)?.mesh?.leaving)).toEqual([true, true]);
    const [view] = env.mesh.views({});
    expect(view.invite).toBe('');
    expect(view.inviteQr).toBeNull();
    expect(view.leaving?.pendingNodes.map((node) => node.name).sort()).toEqual(['10.0.0.8', '10.0.0.9']);
    expect(env.mesh.autoGrantRecipients(profileOf(nodes[0])?.id ?? '').size).toBe(0);
    expect(env.mesh.joinViews()).toEqual([]);
  });

  it('forgets the group once one node took the roster while other devices remain', async () => {
    const env = setup();
    const { groupId, nodes, profileOf, self } = await groupWithNodes(env, [8, 9]);
    const { other } = await addOtherDevice(env, groupId, nodes);
    env.setPhase(profileOf(nodes[1])?.id ?? '', 'closed');
    await env.mesh.leaveGroup(groupId);
    await flush();
    expect(env.mesh.state.get().groups).toHaveLength(0);
    expect(env.storage.secretData.has(`todex.meshDevice.v1.${groupId}`)).toBe(false);
    expect(env.backends.profiles.map((item) => [item.mesh, item.id, item.name])).toEqual([]);
    const members = nodes[0].chain?.head.members.map((member) => member.id) ?? [];
    expect(members).toContain(other.id);
    expect(members).not.toContain(self);
  });

  it('dissolving waits for every node, keeps (and remakes) the pending profiles and re-pushes on reconnect', async () => {
    const env = setup();
    const { groupId, nodes, profileOf } = await groupWithNodes(env, [8, 9]);
    env.setPhase(profileOf(nodes[0])?.id ?? '', 'open');
    await flush();
    await env.mesh.leaveGroup(groupId);
    expect(nodes[0].chain).toBeNull();
    expect(leaving(env)?.pendingNodes).toEqual([nodes[1].nodeId]);
    await flush();
    // The confirmed node's profile goes (it closes this device's sockets); the pending one stays.
    expect(profileOf(nodes[0])).toBeUndefined();
    expect(profileOf(nodes[1])?.mesh?.leaving).toBe(true);

    // The final roster lists no node: a lost profile is made again from the older rosters.
    await env.backends.removeMeshNode(profileOf(nodes[1])?.id ?? '');
    await flush();
    const remade = profileOf(nodes[1]);
    expect(remade?.mesh?.leaving).toBe(true);
    expect(remade?.serverUrl).toBe('http://10.0.0.9:7345');
    expect(env.mesh.state.get().groups).toHaveLength(1);

    env.setPhase(remade?.id ?? '', 'open');
    await flush();
    expect(nodes[1].history.at(-1)).toBeNull();
    await flush();
    expect(env.mesh.state.get().groups).toHaveLength(0);
    expect(env.backends.profiles.some((item) => item.mesh)).toBe(false);
  });

  it('retries the pending nodes, and can forget a group that is still leaving', async () => {
    const env = setup();
    const { groupId, nodes, profileOf } = await groupWithNodes(env, [8]);
    await env.mesh.leaveGroup(groupId);
    expect(leaving(env)?.pendingNodes).toEqual([nodes[0].nodeId]);
    await env.mesh.retryLeave(groupId);
    expect(leaving(env)?.pendingNodes).toEqual([nodes[0].nodeId]);
    await env.mesh.forgetLeavingGroup(groupId);
    expect(env.mesh.state.get().groups).toHaveLength(0);
    expect(profileOf(nodes[0])).toBeUndefined();
    expect(env.storage.secretData.has(`todex.meshDevice.v1.${groupId}`)).toBe(false);
    expect(env.storage.secretData.has(`todex.meshHistory.v1.${groupId}`)).toBe(false);
    // The node never got the roster: it still lists this device.
    expect(nodes[0].chain).not.toBeNull();
  });

  it('applies the leave again on a chain that beat it', async () => {
    const env = setup();
    const { groupId, nodes, self } = await groupWithNodes(env, [8]);
    const { other, chain } = await addOtherDevice(env, groupId, nodes);
    // Another device renames the group twice just before the leave arrives.
    const renamed = verifyMeshChain(appendMeshRoster(verifyMeshChain(appendMeshRoster(chain, { signerSecretKey: seed(6), name: 'Home 2' })), { signerSecretKey: seed(6), name: 'Cabin' }));
    nodes[0].beforePush = () => nodes[0].setChain(renamed);
    await env.mesh.leaveGroup(groupId);
    const head = nodes[0].chain?.head;
    expect(head?.name).toBe('Cabin');
    expect(head?.members.map((member) => member.id)).toContain(other.id);
    expect(head?.members.map((member) => member.id)).not.toContain(self);
    expect(env.mesh.state.get().groups).toHaveLength(0);
  });
});
