import { decodeBase64Url, deviceIdentityFromSecret, encodeBase64Url, generateDeviceIdentity, type DeviceIdentity } from '@todex/protocol/deviceAuth';
import {
  DevicePairingRetryableError,
  PAIRING_POLL_INTERVAL_MS,
  beginDevicePairing,
  nextPairingPollDelayMs,
  type DevicePairingRequest,
  type DevicePairingResult,
} from '@todex/protocol/devicePairing';
import { generateHistoryRecipientKeyPair } from '@todex/protocol/historyCrypto';
import {
  MESH_UPDATED_EVENT,
  appendMeshRoster,
  createMeshGenesis,
  encodeMeshInvite,
  encodeMeshInviteForQr,
  isShareableMeshAddress,
  meshCommands,
  meshMemberForJoinRequest,
  meshNodeMember,
  meshRecoveryKeys,
  meshRelayExpiry,
  meshRelayTicket,
  meshRelayUrl,
  parseMeshInvite,
  parseMeshJoinRequests,
  parseMeshNodeState,
  parseMeshPresence,
  verifyMeshChain,
  verifyMeshNodeInfo,
  type MeshChain,
  type MeshJoinRequest,
  type MeshMember,
  type MeshNodeInfo,
  type MeshPresence,
  type MeshRelayRole,
  type MeshSignedDoc,
} from '@todex/protocol/mesh';
import {
  candidateUrls,
  mergeNodeState,
  normalizeStoredMeshGroups,
  rememberUrl,
  type StoredMeshGroup,
} from '@todex/protocol/meshClient';
import { recoveryWordsFromSeed } from '@todex/protocol/recoveryKey';
import { createRequestId, normalizeServerUrl } from '@todex/protocol/todex';
import { t } from '../i18n';
import { nodeInfosOf, storedChain } from './meshVerify';
import { keyValueStore, secretStore, type KeyValueStore, type SecretStore } from '../platform/storage';
import type { BackendMeshNode, BackendProfile, BackendStore, PairingCredentials } from './backends';
import type { LinkEvents, LinkHandle, LinkStatus } from './link';
import { pairingMessage } from './pairingFlow';
import { createStore, type Store } from './store';

// Device groups on the phone (TodeX_backend docs/mesh-v1.md), ported from the
// desktop's `useMeshGroups`: every node of a group gets a backend profile
// (`profile.mesh`) signed with the group's member key and decrypting with
// the group's history key, so the links and history treat it like any
// paired backend. Each connect merges the node's roster chain and node infos
// (`@todex/protocol/meshClient`) and pushes back when the node is behind;
// `mesh.updated` re-reads. Join requests of every connected node are listed
// for approval, and approving one appends the device to the roster, which
// also covers its history. A node that stays unreachable is tried at its next
// address, then through another node of the group. The phone hears no LAN
// beacons.

const GROUPS_KEY = 'meshGroups.v1';
const PREFS_KEY = 'meshPrefs.v1';
const deviceSecretKey = (groupId: string) => `todex.meshDevice.v1.${groupId}`;
const historySeedKey = (groupId: string) => `todex.meshHistory.v1.${groupId}`;
/** Unreachable this long before the next address is tried. */
const ROTATE_AFTER_MS = 15_000;
/** How often a relayed node's direct addresses are checked. */
const DIRECT_PROBE_MS = 60_000;
const RELAY_TICKET_MS = 24 * 60 * 60 * 1000;
const RELAY_RENEW_MS = 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 5_000;

export type MeshJoinProgress =
  | { status: 'idle' }
  | { status: 'connecting' }
  | { status: 'waiting'; verificationCode: string; nodeName: string; expiresAt: number }
  | { status: 'error'; error: string };

export type MeshState = {
  loaded: boolean;
  groups: StoredMeshGroup[];
  /** Per node profile: its undecided device joins. */
  joinRequests: Record<string, MeshJoinRequest[]>;
  joinProgress: MeshJoinProgress;
  /** Per node profile: which group devices it has connected. */
  presence: Record<string, MeshPresence>;
  /** This device may reach nodes through other nodes. */
  relay: boolean;
};

export type MeshNotice =
  | { kind: 'joinRequested'; request: MeshJoinView }
  | { kind: 'removed'; groupName: string };

export type MeshJoinView = MeshJoinRequest & { profileId: string; groupName: string };

export type MeshMemberView = MeshMember & {
  self: boolean;
  profileId?: string;
  phase?: LinkStatus['phase'];
  info?: MeshNodeInfo;
  /** Reached through this node (its name). */
  via?: string;
  online?: boolean;
  lastSeen?: number;
};

export type MeshGroupView = {
  groupId: string;
  name: string;
  version: number;
  deviceId: string;
  members: MeshMemberView[];
  pending: boolean;
  invite: string;
  /** The invite as a QR code carries it (`encodeMeshInviteForQr`), or null when no node fits one. */
  inviteQr: { text: string; trimmed: boolean } | null;
};

type FailingEntry = { since: number; rotatedAt: number; tried: Set<string>; relaysTried: Set<string>; probedAt: number };

export type MeshGroupsDeps = {
  backends: Pick<BackendStore, 'state' | 'addMeshNode' | 'removeMeshNode' | 'update'>;
  links: {
    statuses: Store<Record<string, LinkStatus>>;
    link: (id: string) => LinkHandle | undefined;
    listen: (events: LinkEvents) => () => void;
    connect: (id: string) => void;
  };
  history: {
    setAutoGrantDevices: (devices: (backendId: string) => ReadonlySet<string>) => void;
    authorizeDevice: (backendId: string, deviceId: string) => Promise<void>;
    installSeed: (backendId: string, seed: Uint8Array) => Promise<void>;
  };
  storage: { kv: KeyValueStore; secrets: SecretStore };
  begin: typeof beginDevicePairing;
  deviceName: () => string;
  fetchImpl: typeof fetch;
  now: () => number;
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

export class MeshGroups {
  readonly state: Store<MeshState> = createStore<MeshState>({
    loaded: false, groups: [], joinRequests: {}, joinProgress: { status: 'idle' }, presence: {}, relay: true,
  });
  private readonly notices = new Set<(notice: MeshNotice) => void>();
  private readonly notified = new Set<string>();
  private readonly syncing = new Map<string, Promise<void>>();
  private readonly creating = new Set<string>();
  private readonly failing = new Map<string, FailingEntry>();
  private joinAbort: AbortController | null = null;
  private checking = false;

  constructor(private readonly deps: MeshGroupsDeps) {}

  /** Loads the groups and follows the links and profiles; returns a stop function. */
  attach(): () => void {
    this.deps.history.setAutoGrantDevices((backendId) => this.autoGrantDeviceIds(backendId));
    const stopLinks = this.deps.links.listen({
      onOpen: (link) => { if (this.profile(link.id)?.mesh) void this.syncProfile(link.id); },
      onMessage: (link, message) => {
        if (message.type !== MESH_UPDATED_EVENT) return;
        const mesh = this.profile(link.id)?.mesh;
        if (!mesh) return;
        const reason = (message.payload as { reason?: unknown } | undefined)?.reason;
        if (reason === 'presence') void this.refreshPresence(link.id, mesh.groupId);
        else void this.syncProfile(link.id);
      },
    });
    const stopProfiles = this.deps.backends.state.subscribe(() => this.reconcile());
    const timer = this.deps.setInterval(() => {
      if (this.checking) return;
      this.checking = true;
      void this.checkReachability().finally(() => { this.checking = false; });
    }, CHECK_INTERVAL_MS);
    void this.load();
    return () => {
      stopLinks();
      stopProfiles();
      this.deps.clearInterval(timer);
    };
  }

  onNotice(listener: (notice: MeshNotice) => void): () => void {
    this.notices.add(listener);
    return () => { this.notices.delete(listener); };
  }

  /** The groups as the settings page shows them. */
  views(statuses: Record<string, LinkStatus>, profiles: BackendProfile[] = this.profiles()): MeshGroupView[] {
    const state = this.state.get();
    return state.groups.map((group) => {
      const chain = storedChain(group);
      const infos = chain ? nodeInfosOf(group, chain) : new Map<string, MeshNodeInfo>();
      const reports = profiles.filter((item) => item.mesh?.groupId === group.groupId).flatMap((item) => (state.presence[item.id] ? [state.presence[item.id]] : []));
      const nameOf = (nodeId: string) => chain?.head.members.find((item) => item.id === nodeId)?.name ?? nodeId;
      const members: MeshMemberView[] = (chain?.head.members ?? []).map((member) => {
        const profile = member.kind === 'node' ? profiles.find((item) => item.mesh?.groupId === group.groupId && item.mesh.nodeId === member.id) : undefined;
        const self = member.id === group.deviceId;
        const lastSeen = Math.max(0, ...reports.map((report) => report.lastSeen[member.id] ?? 0));
        const info = infos.get(member.id);
        return {
          ...member, self,
          ...(profile ? { profileId: profile.id, phase: statuses[profile.id]?.phase ?? 'idle' } : {}),
          ...(profile?.mesh?.via ? { via: nameOf(profile.mesh.via) } : {}),
          ...(info ? { info } : {}),
          ...(member.kind === 'device' ? {
            online: self || reports.some((report) => report.connected.some((item) => item.deviceId === member.id)),
            ...(lastSeen ? { lastSeen } : {}),
          } : {}),
        };
      });
      const inviteNodes = members.filter((member) => member.kind === 'node')
        .map((member) => ({ nodeId: member.id, name: member.name, urls: candidateUrls(group, member.info, member.id, { pinned: member.addresses }).filter(isShareableMeshAddress) }))
        .filter((node) => node.urls.length);
      const name = chain?.head.name ?? group.name;
      const invite = { groupId: group.groupId, name, nodes: inviteNodes };
      return {
        groupId: group.groupId, name, version: chain?.head.version ?? 0, deviceId: group.deviceId, members, pending: !chain,
        invite: inviteNodes.length ? encodeMeshInvite(invite) : '',
        inviteQr: inviteNodes.length ? encodeMeshInviteForQr(invite) : null,
      };
    });
  }

  /** Undecided joins of every connected node, once each. */
  joinViews(): MeshJoinView[] {
    const state = this.state.get();
    const now = this.deps.now();
    const seen = new Set<string>();
    return Object.entries(state.joinRequests).flatMap(([profileId, requests]) => {
      const groupId = this.profile(profileId)?.mesh?.groupId;
      const group = state.groups.find((item) => item.groupId === groupId);
      if (!group) return [];
      const name = storedChain(group)?.head.name ?? group.name;
      return requests.flatMap((request) => {
        if (seen.has(request.requestId) || request.expiresAt <= now) return [];
        seen.add(request.requestId);
        return [{ ...request, profileId, groupName: name }];
      });
    });
  }

  /** Device ids of `profileId`'s group other than this device: their grants need no approval. */
  autoGrantDeviceIds(profileId: string): ReadonlySet<string> {
    const group = this.groupOf(this.profile(profileId)?.mesh?.groupId);
    const chain = group ? storedChain(group) : null;
    return new Set(chain && group ? chain.head.members.filter((member) => member.kind === 'device' && member.id !== group.deviceId).map((member) => member.id) : []);
  }

  setRelayEnabled(relay: boolean): void {
    this.state.set((state) => ({ ...state, relay }));
    void this.deps.storage.kv.setJson(PREFS_KEY, { relay });
  }

  /** A new group with this device in it; returns the recovery words (shown once). */
  async createGroup(name: string): Promise<{ groupId: string; recoveryWords: string[] }> {
    const identity = generateDeviceIdentity();
    const historyKeys = generateHistoryRecipientKeyPair();
    const recoverySeed = generateHistoryRecipientKeyPair().secretKey;
    try {
      const { recovery, signingSeed } = meshRecoveryKeys(recoverySeed);
      signingSeed.fill(0);
      const chain = createMeshGenesis({
        name: name.trim(), creatorSecretKey: decodeBase64Url(identity.secretKey), creatorName: this.deps.deviceName(),
        creatorHistoryKey: historyKeys.publicKey, recovery,
      });
      const groupId = verifyMeshChain(chain).groupId;
      await this.deps.storage.secrets.set(deviceSecretKey(groupId), identity.secretKey);
      await this.deps.storage.secrets.set(historySeedKey(groupId), encodeBase64Url(historyKeys.secretKey));
      this.replaceGroup({ groupId, name: name.trim(), chain, nodeInfos: {}, nodeUrls: {}, deviceId: identity.deviceId, joinedAt: this.deps.now() });
      return { groupId, recoveryWords: recoveryWordsFromSeed(recoverySeed) };
    } finally {
      historyKeys.secretKey.fill(0);
      recoverySeed.fill(0);
    }
  }

  /** Joins the group of `inviteText`: asks the first reachable node, then waits for a device of the group to approve. */
  async joinGroup(inviteText: string): Promise<void> {
    this.joinAbort?.abort();
    const controller = new AbortController();
    this.joinAbort = controller;
    const { signal } = controller;
    this.setJoinProgress({ status: 'connecting' });
    try {
      const invite = parseMeshInvite(inviteText);
      if (this.groupOf(invite.groupId)) throw new Error(t('mesh.alreadyMember'));
      const identity = generateDeviceIdentity();
      const historyKeys = generateHistoryRecipientKeyPair();
      let request: DevicePairingRequest | undefined;
      let reached: { nodeId: string; name: string; url: string } | undefined;
      let lastError: unknown;
      for (const node of invite.nodes) {
        for (const url of node.urls) {
          try {
            request = await this.deps.begin(url, this.deps.deviceName(), identity, signal, {
              message: pairingMessage, mesh: { kind: 'deviceJoin', groupId: invite.groupId, historyKey: historyKeys.publicKey },
            });
            reached = { nodeId: node.nodeId, name: node.name, url };
            break;
          } catch (error) {
            if (signal.aborted) throw error;
            lastError = error;
          }
        }
        if (request) break;
      }
      if (!request || !reached) throw lastError instanceof Error ? lastError : new Error(t('mesh.noNodeReachable'));
      this.setJoinProgress({ status: 'waiting', verificationCode: request.verificationCode, nodeName: reached.name, expiresAt: request.expiresAt });
      const result = await pollUntilDone(request, this.deps.now, signal);
      if (result.status !== 'approved') throw new Error(t(result.status === 'rejected' ? 'mesh.joinRejected' : 'mesh.joinExpired'));
      await this.deps.storage.secrets.set(deviceSecretKey(invite.groupId), identity.secretKey);
      await this.deps.storage.secrets.set(historySeedKey(invite.groupId), encodeBase64Url(historyKeys.secretKey));
      this.replaceGroup({
        groupId: invite.groupId, name: invite.name, chain: [], nodeInfos: {}, nodeUrls: { [reached.nodeId]: [reached.url] },
        deviceId: identity.deviceId, joinedAt: this.deps.now(),
      });
      await this.addNodeProfile(invite.groupId, reached.nodeId, reached.name, reached.url, identity, historyKeys.secretKey, {
        encryptionProtocol: result.pin.encryptionProtocol, encryptionPublicKey: result.pin.encryptionPublicKey,
      });
      historyKeys.secretKey.fill(0);
      this.setJoinProgress({ status: 'idle' });
    } catch (error) {
      this.setJoinProgress(signal.aborted ? { status: 'idle' } : { status: 'error', error: error instanceof Error ? error.message : t('mesh.joinFailed') });
    } finally {
      if (this.joinAbort === controller) this.joinAbort = null;
    }
  }

  cancelJoin(): void {
    this.joinAbort?.abort();
    this.setJoinProgress({ status: 'idle' });
  }

  async approveJoin(request: MeshJoinView): Promise<void> {
    const identity = await this.identityOf(request.groupId);
    const member = meshMemberForJoinRequest(request, identity.deviceId);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await this.syncProfile(request.profileId);
      const group = this.groupOf(request.groupId);
      const chain = group ? storedChain(group) : null;
      if (!group || !chain) throw new Error(t('mesh.groupMissing'));
      const docs = appendMeshRoster(chain, {
        signerSecretKey: decodeBase64Url(identity.secretKey),
        members: [...chain.head.members.filter((item) => item.id !== member.id), member],
      });
      try {
        await this.request(request.profileId, meshCommands.joinApprove(request.requestId, docs));
      } catch (error) {
        // The group changed meanwhile: approve again on the newest roster.
        if (attempt === 0 && (error as { code?: string }).code === 'CONFLICT') continue;
        throw error;
      }
      const next = { ...group, chain: docs };
      this.replaceGroup(next);
      await this.pushToAll(next);
      break;
    }
    this.dropRequest(request);
  }

  async rejectJoin(request: MeshJoinView): Promise<void> {
    await this.request(request.profileId, meshCommands.joinReject(request.requestId));
    this.dropRequest(request);
  }

  /** Adds a backend this phone pairs with point to point: its history is re-wrapped for the group key, then the profile switches to the group's keys in place. */
  async addPairedBackend(groupId: string, profileId: string): Promise<void> {
    const profile = this.profile(profileId);
    if (!profile || profile.mesh) throw new Error(t('mesh.backendUnavailable'));
    const response = await this.request(profileId, meshCommands.nodeGet());
    const nodeId = typeof response.nodeId === 'string' ? response.nodeId : '';
    const nodePublicKey = typeof response.nodePublicKey === 'string' ? response.nodePublicKey : '';
    const nodeInfoDoc = response.nodeInfo as MeshSignedDoc;
    const info = verifyMeshNodeInfo(nodeInfoDoc, nodePublicKey);
    if (info.nodeId !== nodeId) throw new Error(t('mesh.backendUnavailable'));
    const identity = await this.identityOf(groupId);
    const group = await this.editRoster(groupId, (chain, self) => ({
      members: [...chain.head.members.filter((member) => member.id !== nodeId),
        meshNodeMember({ publicKey: decodeBase64Url(nodePublicKey), name: profile.name || info.name, addedBy: self })],
    }), [profileId]);
    const withInfo = { ...group, nodeInfos: { ...group.nodeInfos, [nodeId]: nodeInfoDoc }, nodeUrls: { ...group.nodeUrls, [nodeId]: [profile.serverUrl] } };
    this.replaceGroup(withInfo);
    // The node opened a grant for the group key; this profile's own key still opens everything.
    await this.deps.history.authorizeDevice(profileId, identity.deviceId);
    const seed = await this.historySeed(groupId);
    await this.deps.history.installSeed(profileId, seed);
    seed.fill(0);
    await this.deps.backends.update(profileId, {
      deviceSecret: identity.secretKey, encryptionProtocol: info.transportProtocol, encryptionPublicKey: info.transportPublicKey,
      transportVerified: true, mesh: { groupId, nodeId },
    });
    await this.pushToAll(withInfo);
  }

  /** Adds a backend by address and its join code. */
  async addBackendWithCode(groupId: string, serverUrl: string, joinCode: string, signal?: AbortSignal): Promise<void> {
    const identity = await this.identityOf(groupId);
    const request = await this.deps.begin(serverUrl, this.deps.deviceName(), identity, signal, {
      message: pairingMessage, mesh: { kind: 'nodeJoin', groupId, joinCode },
    });
    const result = await pollUntilDone(request, this.deps.now, signal);
    if (result.status !== 'approved' || !result.mesh?.nodeId || !result.mesh.nodePublicKey) throw new Error(t('mesh.joinCodeRejected'));
    const { nodeId, nodePublicKey } = result.mesh;
    const name = result.mesh.nodeName ?? hostOf(serverUrl);
    // The address the user reached the node at is pinned for the whole group:
    // the node may not know it (a public address behind NAT).
    const pinned = isShareableMeshAddress(serverUrl) ? { addresses: [normalizeServerUrl(serverUrl)] } : {};
    // Until its profile exists, reconcile must not create a second one for
    // the node this puts in the roster.
    const reserved = `${groupId}/${nodeId}`;
    this.creating.add(reserved);
    try {
      const group = await this.editRoster(groupId, (chain, self) => ({
        members: [...chain.head.members.filter((member) => member.id !== nodeId),
          { ...meshNodeMember({ publicKey: decodeBase64Url(nodePublicKey), name, addedBy: self }), ...pinned }],
      }));
      this.replaceGroup({ ...group, nodeUrls: { ...group.nodeUrls, [nodeId]: [serverUrl] } });
      const seed = await this.historySeed(groupId);
      try {
        // The node admits this key until it receives the chain, which the first sync pushes.
        await this.addNodeProfile(groupId, nodeId, name, serverUrl, identity, seed, {
          encryptionProtocol: result.pin.encryptionProtocol, encryptionPublicKey: result.pin.encryptionPublicKey,
        });
      } finally {
        seed.fill(0);
      }
    } finally {
      this.creating.delete(reserved);
    }
  }

  async removeMember(groupId: string, memberId: string): Promise<void> {
    const group = this.groupOf(groupId);
    const removed = this.profileOf(groupId, memberId);
    await this.editRoster(groupId, (chain) => {
      const members = chain.head.members.filter((member) => member.id !== memberId);
      if (!members.some((member) => member.kind === 'device')) throw new Error(t('mesh.lastDevice'));
      return { members };
    }, removed ? [removed.id] : []);
    if (group?.deviceId === memberId) await this.forgetGroup(groupId);
  }

  /** Leaves the group; the last device dissolves it (every node leaves). */
  async leaveGroup(groupId: string): Promise<void> {
    const group = this.groupOf(groupId);
    const chain = group ? storedChain(group) : null;
    if (group && chain) {
      const others = chain.head.members.some((member) => member.kind === 'device' && member.id !== group.deviceId);
      await this.editRoster(groupId, (current, self) => ({
        members: others ? current.head.members.filter((member) => member.id !== self) : current.head.members.filter((member) => member.kind === 'device'),
      }), this.connectedProfiles(groupId).map((profile) => profile.id));
    }
    await this.forgetGroup(groupId);
  }

  /** A node's roster entry: pinned addresses, relay role, reachable through a relay. */
  async updateNode(groupId: string, nodeId: string, patch: { addresses?: string[]; relay?: MeshRelayRole; relayTarget?: boolean }): Promise<void> {
    await this.editRoster(groupId, (chain) => ({
      members: chain.head.members.map((member) => {
        if (member.id !== nodeId || member.kind !== 'node') return member;
        const next: MeshMember = { ...member, ...patch };
        if (!next.addresses?.length) delete next.addresses;
        if (next.relay === 'allowed') delete next.relay;
        if (next.relayTarget !== false) delete next.relayTarget;
        return next;
      }),
    }));
  }

  /** Tries a node again from its best address. */
  retryNode(profileId: string): void {
    this.failing.delete(profileId);
    this.deps.links.connect(profileId);
  }

  // --- internals ---------------------------------------------------------------

  private async load(): Promise<void> {
    const [groups, prefs] = await Promise.all([
      this.deps.storage.kv.getJson(GROUPS_KEY).catch(() => null),
      this.deps.storage.kv.getJson(PREFS_KEY).catch(() => null),
    ]);
    const relay = (prefs as { relay?: unknown } | null)?.relay !== false;
    this.state.set((state) => ({ ...state, loaded: true, groups: normalizeStoredMeshGroups(groups), relay }));
    this.reconcile();
  }

  private profiles(): BackendProfile[] {
    return this.deps.backends.state.get().profiles;
  }

  private profile(id: string): BackendProfile | undefined {
    return this.profiles().find((profile) => profile.id === id);
  }

  private profileOf(groupId: string, nodeId: string): BackendProfile | undefined {
    return this.profiles().find((profile) => profile.mesh?.groupId === groupId && profile.mesh.nodeId === nodeId);
  }

  private groupOf(groupId: string | undefined): StoredMeshGroup | undefined {
    return this.state.get().groups.find((group) => group.groupId === groupId);
  }

  private connectedProfiles(groupId: string): BackendProfile[] {
    const statuses = this.deps.links.statuses.get();
    return this.profiles().filter((profile) => profile.mesh?.groupId === groupId && statuses[profile.id]?.phase === 'open' && statuses[profile.id]?.version?.mesh === 1);
  }

  private setJoinProgress(joinProgress: MeshJoinProgress): void {
    this.state.set((state) => ({ ...state, joinProgress }));
  }

  private replaceGroup(group: StoredMeshGroup): void {
    this.state.set((state) => ({
      ...state,
      groups: state.groups.some((item) => item.groupId === group.groupId)
        ? state.groups.map((item) => (item.groupId === group.groupId ? group : item))
        : [...state.groups, group],
    }));
    void this.deps.storage.kv.setJson(GROUPS_KEY, this.state.get().groups);
    this.reconcile();
  }

  private dropRequest(request: MeshJoinView): void {
    this.state.set((state) => ({
      ...state,
      joinRequests: { ...state.joinRequests, [request.profileId]: (state.joinRequests[request.profileId] ?? []).filter((item) => item.requestId !== request.requestId) },
    }));
  }

  private request(profileId: string, frame: { type: string; payload: Record<string, unknown> }): Promise<Record<string, unknown>> {
    const link = this.deps.links.link(profileId);
    if (!link) return Promise.reject(new Error(t('history.notConnected')));
    return link.request(frame.type, frame.payload);
  }

  private async identityOf(groupId: string): Promise<DeviceIdentity> {
    const identity = deviceIdentityFromSecret(await this.deps.storage.secrets.get(deviceSecretKey(groupId)));
    if (!identity) throw new Error(t('mesh.keyMissing'));
    return identity;
  }

  private async historySeed(groupId: string): Promise<Uint8Array> {
    const saved = await this.deps.storage.secrets.get(historySeedKey(groupId));
    const seed = saved ? decodeBase64Url(saved) : null;
    if (!seed || seed.length !== 32) throw new Error(t('mesh.keyMissing'));
    return seed;
  }

  private async addNodeProfile(
    groupId: string, nodeId: string, name: string, serverUrl: string, identity: DeviceIdentity, seed: Uint8Array,
    pin: Pick<PairingCredentials, 'encryptionProtocol' | 'encryptionPublicKey'>,
  ): Promise<void> {
    // A node that has a profile (added again, or created meanwhile) keeps it,
    // at the new address and key.
    const existing = this.profileOf(groupId, nodeId);
    const id = existing?.id ?? createRequestId('backend');
    // The history key is in place before the first connect registers it.
    await this.deps.history.installSeed(id, seed);
    if (existing) {
      await this.deps.backends.update(id, {
        name, serverUrl, deviceSecret: identity.secretKey, ...pin, transportVerified: true,
      });
      return;
    }
    await this.deps.backends.addMeshNode({
      id, name, serverUrl, mesh: { groupId, nodeId },
      credentials: { deviceSecret: identity.secretKey, ...pin, transportVerified: true },
    });
  }

  private async pushToAll(group: StoredMeshGroup, extraProfileIds: string[] = []): Promise<void> {
    const ids = new Set([...this.connectedProfiles(group.groupId).map((profile) => profile.id), ...extraProfileIds]);
    const infos = Object.values(group.nodeInfos);
    await Promise.all([...ids].map((profileId) => this.request(profileId, meshCommands.statePush(group.chain, infos)).catch(() => undefined)));
  }

  private async editRoster(
    groupId: string,
    edit: (chain: MeshChain, self: string) => { members?: MeshMember[]; name?: string },
    extraProfileIds: string[] = [],
  ): Promise<StoredMeshGroup> {
    for (const profile of this.connectedProfiles(groupId)) await this.syncProfile(profile.id);
    const group = this.groupOf(groupId);
    const chain = group ? storedChain(group) : null;
    if (!group || !chain) throw new Error(t('mesh.groupMissing'));
    const identity = await this.identityOf(groupId);
    const change = edit(chain, identity.deviceId);
    const docs = appendMeshRoster(chain, { signerSecretKey: decodeBase64Url(identity.secretKey), ...change });
    const next = { ...group, chain: docs, name: change.name ?? group.name };
    await this.pushToAll(next, extraProfileIds);
    this.replaceGroup(next);
    return next;
  }

  private async forgetGroup(groupId: string): Promise<void> {
    for (const profile of this.profiles()) {
      if (profile.mesh?.groupId === groupId) await this.deps.backends.removeMeshNode(profile.id);
    }
    this.state.set((state) => ({ ...state, groups: state.groups.filter((item) => item.groupId !== groupId) }));
    await this.deps.storage.kv.setJson(GROUPS_KEY, this.state.get().groups);
    await this.deps.storage.secrets.remove(deviceSecretKey(groupId)).catch(() => undefined);
    await this.deps.storage.secrets.remove(historySeedKey(groupId)).catch(() => undefined);
  }

  private async refreshPresence(profileId: string, groupId: string): Promise<void> {
    try {
      const reported = parseMeshPresence(await this.request(profileId, meshCommands.presenceGet(groupId)));
      this.state.set((state) => ({ ...state, presence: { ...state.presence, [profileId]: reported } }));
    } catch {
      // Older nodes do not report presence.
    }
  }

  /** Reads one node's group state and join requests and merges them. */
  syncProfile(profileId: string): Promise<void> {
    const running = this.syncing.get(profileId);
    if (running) return running;
    const run = (async () => {
      const profile = this.profile(profileId);
      const stored = this.groupOf(profile?.mesh?.groupId);
      if (!profile?.mesh || !stored) return;
      const state = parseMeshNodeState(await this.request(profileId, meshCommands.stateGet()));
      if (state.nodeId !== profile.mesh.nodeId) {
        // The invite named the node; the node's own answer wins.
        await this.deps.backends.update(profileId, { mesh: { ...profile.mesh, nodeId: state.nodeId } });
      }
      const remote = state.groups.find((item) => item.groupId === stored.groupId);
      const outcome = mergeNodeState(stored, { nodeId: state.nodeId, nodeInfo: state.nodeInfo, chain: remote?.chain, nodeInfos: remote?.nodeInfos });
      let group = outcome.group;
      const remembered = profile.mesh.via ? null : rememberUrl(group, state.nodeId, profile.serverUrl);
      if (remembered) group = remembered;
      if (outcome.removed) {
        this.emit({ kind: 'removed', groupName: group.name });
        await this.forgetGroup(group.groupId);
        return;
      }
      if (outcome.changed || remembered) this.replaceGroup(group);
      if (outcome.push) {
        await this.request(profileId, meshCommands.statePush(group.chain, Object.values(group.nodeInfos))).catch(() => undefined);
      }
      const requests = parseMeshJoinRequests(await this.request(profileId, meshCommands.joinList()))
        .filter((request) => request.groupId === group.groupId);
      const name = storedChain(group)?.head.name ?? group.name;
      for (const request of requests) {
        if (this.notified.has(request.requestId)) continue;
        this.notified.add(request.requestId);
        this.emit({ kind: 'joinRequested', request: { ...request, profileId, groupName: name } });
      }
      this.state.set((current) => ({ ...current, joinRequests: { ...current.joinRequests, [profileId]: requests } }));
      await this.refreshPresence(profileId, group.groupId);
    })().catch(() => undefined).finally(() => { this.syncing.delete(profileId); });
    this.syncing.set(profileId, run);
    return run;
  }

  private emit(notice: MeshNotice): void {
    this.notices.forEach((listener) => listener(notice));
  }

  /** Profiles follow the rosters: one per node, pinned to its signed info's transport key; nodes the roster dropped lose theirs. */
  private reconcile(): void {
    const state = this.state.get();
    if (!state.loaded || !this.deps.backends.state.get().hydrated) return;
    const profiles = this.profiles();
    for (const group of state.groups) {
      const chain = storedChain(group);
      if (!chain) continue;
      const infos = nodeInfosOf(group, chain);
      const nodeIds = new Set<string>();
      for (const member of chain.head.members) {
        if (member.kind !== 'node') continue;
        nodeIds.add(member.id);
        const info = infos.get(member.id);
        // One profile per node: a second one (two paths created it at once)
        // goes, the first created stays.
        const [existing, ...extra] = profiles
          .filter((profile) => profile.mesh?.groupId === group.groupId && profile.mesh.nodeId === member.id)
          .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id));
        for (const duplicate of extra) void this.deps.backends.removeMeshNode(duplicate.id);
        if (existing) {
          const patch: Partial<BackendProfile> = {};
          // The group names its nodes: the roster's name wins.
          if (existing.name !== member.name) patch.name = member.name;
          if (info && (existing.encryptionProtocol !== info.transportProtocol || existing.encryptionPublicKey !== info.transportPublicKey)) {
            Object.assign(patch, { encryptionProtocol: info.transportProtocol, encryptionPublicKey: info.transportPublicKey, transportVerified: true });
          }
          if (Object.keys(patch).length) void this.deps.backends.update(existing.id, patch);
          continue;
        }
        const url = candidateUrls(group, info, member.id, { pinned: member.addresses })[0];
        const key = `${group.groupId}/${member.id}`;
        if (!info || !url || this.creating.has(key)) continue;
        this.creating.add(key);
        void (async () => {
          const seed = await this.historySeed(group.groupId);
          try {
            await this.addNodeProfile(group.groupId, member.id, member.name, url, await this.identityOf(group.groupId), seed, {
              encryptionProtocol: info.transportProtocol, encryptionPublicKey: info.transportPublicKey,
            });
          } finally {
            seed.fill(0);
          }
        })().catch(() => undefined).finally(() => { this.creating.delete(key); });
      }
      for (const profile of profiles) {
        if (profile.mesh?.groupId === group.groupId && !nodeIds.has(profile.mesh.nodeId)) void this.deps.backends.removeMeshNode(profile.id);
      }
    }
    const known = new Set(state.groups.map((group) => group.groupId));
    for (const profile of profiles) {
      if (profile.mesh && !known.has(profile.mesh.groupId)) void this.deps.backends.removeMeshNode(profile.id);
    }
  }

  /**
   * Getting back to a node (the desktop's rotation): an unreachable node is
   * tried at each address in turn, then, when this device relays, through
   * another connected node of the group; a relayed node's direct addresses
   * are checked every minute and its ticket renewed before it expires.
   */
  /** One round of it; the timer runs it every few seconds. */
  async checkReachability(): Promise<void> {
    const now = this.deps.now();
    const statuses = this.deps.links.statuses.get();
    for (const profile of this.profiles()) {
      const mesh = profile.mesh;
      if (!mesh) continue;
      const group = this.groupOf(mesh.groupId);
      const chain = group ? storedChain(group) : null;
      if (!group || !chain) continue;
      const member = chain.head.members.find((item) => item.id === mesh.nodeId);
      const urls = candidateUrls(group, nodeInfosOf(group, chain).get(mesh.nodeId), mesh.nodeId, { pinned: member?.addresses });
      const phase = statuses[profile.id]?.phase;
      const entry = this.failing.get(profile.id) ?? { since: now, rotatedAt: 0, tried: new Set<string>(), relaysTried: new Set<string>(), probedAt: now };
      if (phase === 'open') {
        this.failing.set(profile.id, { ...entry, since: now, tried: new Set(), relaysTried: new Set() });
        if (!mesh.via) continue;
        if (now - entry.probedAt >= DIRECT_PROBE_MS) {
          this.failing.set(profile.id, { ...entry, since: now, tried: new Set(), relaysTried: new Set(), probedAt: now });
          for (const url of urls) {
            if (await this.reachable(url)) {
              await this.moveTo(profile, url);
              break;
            }
          }
        } else {
          const expiry = meshRelayExpiry(profile.serverUrl);
          if (expiry !== null && expiry - now < RELAY_RENEW_MS) {
            const relay = await this.relayFor(profile, chain);
            if (relay) await this.moveTo(profile, relay.url, relay.via);
          }
        }
        continue;
      }
      if (phase !== 'error' && phase !== 'closed' && phase !== 'connecting') continue;
      this.failing.set(profile.id, entry);
      if (now - entry.since < ROTATE_AFTER_MS || now - entry.rotatedAt < ROTATE_AFTER_MS) continue;
      const tried = mesh.via ? entry.tried : new Set([...entry.tried, profile.serverUrl]);
      const relaysTried = mesh.via ? new Set([...entry.relaysTried, mesh.via]) : entry.relaysTried;
      const next = urls.find((url) => !tried.has(url));
      // An address that does not answer keeps its attempt connecting for
      // minutes: it gives way to one not tried yet. With none left, the
      // attempt runs out before relaying or starting over (a backend that
      // is still starting answers late, not never).
      if (phase === 'connecting' && !next) continue;
      entry.rotatedAt = now;
      entry.tried = tried;
      entry.relaysTried = relaysTried;
      if (next) {
        await this.moveTo(profile, next);
        continue;
      }
      // Every address failed (and every relay tried so far): the next
      // relay, else start over from the first address.
      const relay = await this.relayFor(profile, chain, relaysTried);
      if (relay) {
        await this.moveTo(profile, relay.url, relay.via);
        continue;
      }
      entry.tried = new Set();
      entry.relaysTried = new Set();
      if (urls[0] && (mesh.via || urls.length > 1)) await this.moveTo(profile, urls[0]);
    }
  }

  private async moveTo(profile: BackendProfile, serverUrl: string, via?: string): Promise<void> {
    const { via: _via, ...node } = profile.mesh as BackendMeshNode;
    // The same key and pin: only the address (and the relay) changes.
    await this.deps.backends.update(profile.id, {
      serverUrl, mesh: via ? { ...node, via } : node,
      deviceSecret: profile.deviceSecret, encryptionProtocol: profile.encryptionProtocol,
      encryptionPublicKey: profile.encryptionPublicKey, transportVerified: profile.transportVerified,
    });
  }

  /** `skip`: relays that already failed to reach this node (a relay may not
   * reach every node, e.g. a public node a LAN-only one). */
  private async relayFor(profile: BackendProfile, chain: MeshChain, skip: ReadonlySet<string> = new Set()): Promise<{ url: string; via: string } | null> {
    const mesh = profile.mesh;
    const target = chain.head.members.find((member) => member.id === mesh?.nodeId);
    if (!mesh || !this.state.get().relay || !target || target.relayTarget === false) return null;
    const statuses = this.deps.links.statuses.get();
    const roleOf = (nodeId: string) => chain.head.members.find((member) => member.id === nodeId)?.relay ?? 'allowed';
    const relays = this.profiles()
      .filter((item) => item.id !== profile.id && item.mesh?.groupId === mesh.groupId && !item.mesh.via
        && statuses[item.id]?.phase === 'open' && /^https?:\/\//.test(item.serverUrl) && roleOf(item.mesh.nodeId) !== 'denied'
        && !skip.has(item.mesh.nodeId))
      .sort((a, b) => Number(roleOf(b.mesh?.nodeId ?? '') === 'preferred') - Number(roleOf(a.mesh?.nodeId ?? '') === 'preferred'));
    const relay = relays[0];
    if (!relay?.mesh) return null;
    const identity = await this.identityOf(mesh.groupId);
    const ticket = meshRelayTicket({
      deviceSecretKey: decodeBase64Url(identity.secretKey), deviceId: identity.deviceId,
      relayNodeId: relay.mesh.nodeId, targetNodeId: mesh.nodeId, expiresAt: this.deps.now() + RELAY_TICKET_MS,
    });
    return { url: meshRelayUrl(relay.serverUrl, mesh.nodeId, ticket), via: relay.mesh.nodeId };
  }

  private async reachable(url: string): Promise<boolean> {
    try {
      const response = await this.deps.fetchImpl(`${url}/health`, { signal: AbortSignal.timeout(3_000) });
      return response.ok;
    } catch {
      return false;
    }
  }
}

/** Polls a pairing request until it is decided (transient failures back off). */
async function pollUntilDone(request: DevicePairingRequest, now: () => number, signal?: AbortSignal): Promise<DevicePairingResult> {
  let approved = false;
  try {
    let delay = 0;
    for (;;) {
      if (signal?.aborted) throw new Error('aborted');
      if (now() >= request.expiresAt) return { status: 'expired' };
      if (delay) await wait(delay, signal);
      try {
        const result = await request.poll(signal);
        if (result.status === 'pending') {
          delay = delay ? (request.pollIntervalMs || PAIRING_POLL_INTERVAL_MS) : 300;
          continue;
        }
        approved = result.status === 'approved';
        return result;
      } catch (error) {
        if (!(error instanceof DevicePairingRetryableError)) throw error;
        delay = nextPairingPollDelayMs(delay || request.pollIntervalMs || PAIRING_POLL_INTERVAL_MS, error);
      }
    }
  } finally {
    if (!approved) await request.cancel().catch(() => undefined);
  }
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function hostOf(serverUrl: string): string {
  try {
    return new URL(serverUrl).hostname || serverUrl;
  } catch {
    return serverUrl;
  }
}

export const defaultMeshStorage = { kv: keyValueStore, secrets: secretStore };
