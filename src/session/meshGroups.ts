import { decodeBase64Url, encodeBase64Url, generateDeviceIdentity, type DeviceIdentity } from '@todex/protocol/deviceAuth';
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
  meshChainHead,
  meshChainWins,
  meshCommands,
  meshMemberForJoinRequest,
  meshNodeMember,
  meshRecoveryKeys,
  meshRelayExpiry,
  meshRelayTicket,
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
  confirmLeave,
  leaveDelivered,
  mergeNodeState,
  normalizeStoredMeshGroups,
  rememberUrl,
  startLeave,
  type StoredMeshGroup,
} from '@todex/protocol/meshClient';
import {
  MESH_PATH_MEASURE_MS,
  addMeshPathSample,
  meshPathCandidates,
  meshPathKeyOf,
  meshPathLatency,
  pickMeshPath,
  probeMeshPath,
  raceMeshPaths,
  type MeshPath,
  type MeshPathSamples,
} from '@todex/protocol/meshPaths';
import { recoveryWordsFromSeed } from '@todex/protocol/recoveryKey';
import { createRequestId, normalizeServerUrl } from '@todex/protocol/todex';
import { t } from '../i18n';
import { meshVerifiers, nodeInfosOf, primeMeshGroup, storedChain } from './meshVerify';
import { keyValueStore, secretStore, type KeyValueStore, type SecretStore } from '../platform/storage';
import type { BackendMeshNode, BackendProfile, BackendStore, PairingCredentials } from './backends';
import type { LinkEvents, LinkHandle, LinkStatus } from './link';
import { pairingMessage } from './pairingFlow';
import { createStore, type Store } from './store';
import { cachedDeviceIdentity } from './deviceIdentity';
import { PERF_PROBE, perfNote, perfTime } from '../dev/jsBlockProbe';

// Device groups on the phone (TodeX_backend docs/mesh-v1.md), ported from the
// desktop's `useMeshGroups`: every node of a group gets a backend profile
// (`profile.mesh`) signed with the group's member key and decrypting with
// the group's history key, so the links and history treat it like any
// paired backend. Each connect merges the node's roster chain and node infos
// (`@todex/protocol/meshClient`) and pushes back when the node is behind;
// `mesh.updated` re-reads. Join requests of every connected node are listed
// for approval, and approving one appends the device to the roster, which
// also covers its history. A node is reached by the fastest path that works:
// its addresses and relays through the other nodes race, and an open node
// moves to a clearly faster one (`@todex/protocol/meshPaths`). The phone
// hears no LAN beacons.

const GROUPS_KEY = 'meshGroups.v1';
const PREFS_KEY = 'meshPrefs.v1';
const deviceSecretKey = (groupId: string) => `todex.meshDevice.v1.${groupId}`;
const historySeedKey = (groupId: string) => `todex.meshHistory.v1.${groupId}`;
/**
 * A node not open this long races its paths; again at most every 10 s. A node
 * first seen not open is checked again when its 2 s are up, rather than at the
 * next round of `CHECK_INTERVAL_MS`, which made a cold start with a node's own
 * address down wait about 10 s for its relay.
 */
const RACE_AFTER_MS = 2_000;
const RACE_AGAIN_MS = 10_000;
const RELAY_TICKET_MS = 24 * 60 * 60 * 1000;
const RELAY_RENEW_MS = 60 * 60 * 1000;
/**
 * A relay ticket is signed again only once it has less than this left, so the
 * races and the minute's measures do not sign one per relay each time. Well
 * above `RELAY_RENEW_MS`: renewing a ticket always gets a fresh one.
 */
const RELAY_TICKET_REUSE_MS = RELAY_TICKET_MS / 2;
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
  /** Nodes: their backend reported it can be a hub (`meshHub`); a hub
   * already set stays editable. */
  hubCapable?: boolean;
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
  /** This device is leaving: the nodes that have not confirmed the final roster yet. */
  leaving?: { pendingNodes: { id: string; name: string; profileId?: string; phase: LinkStatus['phase'] }[] };
};

/** What one node made of a pushed chain. */
type PushOutcome = { confirmed: boolean; fork?: MeshSignedDoc[] };

/** The edit that leaves a group: this device goes; as the last device, every node goes (dissolving). */
const leaveEdit = (current: MeshChain, self: string): { members: MeshMember[] } => ({
  members: current.head.members.some((member) => member.kind === 'device' && member.id !== self)
    ? current.head.members.filter((member) => member.id !== self)
    : current.head.members.filter((member) => member.kind === 'device'),
});

/** `docs` is `base` or a chain built on it (the same documents first). */
function descendsFrom(docs: readonly MeshSignedDoc[], base: readonly MeshSignedDoc[]): boolean {
  return docs.length >= base.length && base.every((doc, index) => docs[index]?.body === doc.body && docs[index]?.sig === doc.sig);
}

/** How a node is being reached: recent probe times per path, and when it last raced, measured and moved. */
type PathState = {
  samples: Map<string, MeshPathSamples>;
  busy: boolean;
  notOpenSince: number | null;
  racedAt: number;
  measuredAt: number;
  switchedAt: number;
  /** Measured since the link last opened (reset whenever it is not open). */
  measuredSinceOpen: boolean;
};

export type MeshGroupsDeps = {
  backends: Pick<BackendStore, 'state' | 'addMeshNode' | 'removeMeshNode' | 'update'>;
  links: {
    statuses: Store<Record<string, LinkStatus>>;
    link: (id: string) => LinkHandle | undefined;
    listen: (events: LinkEvents) => () => void;
    connect: (id: string) => void;
  };
  history: {
    setAutoGrantDevices: (devices: (backendId: string) => ReadonlyMap<string, string>) => void;
    setGroupSeedSource: (source: (backendId: string) => Promise<Uint8Array | null>) => void;
    authorizeDevice: (backendId: string, deviceId: string, historyKey: string) => Promise<void>;
    installSeed: (backendId: string, seed: Uint8Array) => Promise<void>;
  };
  storage: { kv: KeyValueStore; secrets: SecretStore };
  begin: typeof beginDevicePairing;
  deviceName: () => string;
  fetchImpl: typeof fetch;
  now: () => number;
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
  /** One-off checks: a node's race once its 2 s are up. */
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** Gives the JS thread back while loaded groups are verified (a timer turn by default). */
  yieldTurn?: () => Promise<void>;
};

const yieldTurn = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/**
 * A roster name the nodes accept (TodeX_backend `validate_device_name`, the
 * desktop's `isValidMemberName`): 1 to 80 characters, no control or
 * bidirectional formatting characters. Callers trim it first. The control
 * characters (Unicode Cc) are spelled out rather than `\p{Cc}`.
 */
export function isValidMemberName(name: string): boolean {
  const length = [...name].length;
  return length > 0 && length <= 80 && !/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(name);
}

export class MeshGroups {
  readonly state: Store<MeshState> = createStore<MeshState>({
    loaded: false, groups: [], joinRequests: {}, joinProgress: { status: 'idle' }, presence: {}, relay: true,
  });
  private readonly notices = new Set<(notice: MeshNotice) => void>();
  private readonly notified = new Set<string>();
  private readonly syncing = new Map<string, Promise<void>>();
  private readonly creating = new Set<string>();
  private readonly paths = new Map<string, PathState>();
  /** Signed relay tickets by `deviceId\0relay\0target`, reused while they have `RELAY_TICKET_REUSE_MS` left. */
  private readonly tickets = new Map<string, { ticket: string; expiresAt: number }>();
  private joinAbort: AbortController | null = null;
  private checking = false;
  /** A check was asked for while one ran: it runs once that one ends. */
  private checkAgain = false;
  private attached = false;
  private readonly checkTimers = new Set<unknown>();

  constructor(private readonly deps: MeshGroupsDeps) {}

  /** Loads the groups and follows the links and profiles; returns a stop function. */
  attach(): () => void {
    this.attached = true;
    this.deps.history.setAutoGrantDevices((backendId) => this.autoGrantRecipients(backendId));
    // A node's history key is its group's: a lost or reset seed gets that back.
    this.deps.history.setGroupSeedSource(async (backendId) => {
      const groupId = this.profile(backendId)?.mesh?.groupId;
      return groupId && this.groupOf(groupId) ? this.historySeed(groupId) : null;
    });
    const stopLinks = this.deps.links.listen({
      onOpen: (link) => { if (this.profile(link.id)?.mesh) void this.syncProfile(link.id); },
      onMessage: (link, message) => {
        if (message.type !== MESH_UPDATED_EVENT) return;
        const mesh = this.profile(link.id)?.mesh;
        if (!mesh) return;
        const reason = (message.payload as { reason?: unknown } | undefined)?.reason;
        if (reason !== 'presence') void this.syncProfile(link.id);
        else if (!this.groupOf(mesh.groupId)?.leaving) void this.refreshPresence(link.id, mesh.groupId);
      },
    });
    const stopProfiles = this.deps.backends.state.subscribe(() => this.reconcile());
    const timer = this.deps.setInterval(() => this.runCheck(false), CHECK_INTERVAL_MS);
    // The first round right away: a node's 2 s start when the app does, not at the first round.
    void this.load().then(() => this.runCheck(false));
    return () => {
      this.attached = false;
      stopLinks();
      stopProfiles();
      this.deps.clearInterval(timer);
      for (const handle of this.checkTimers) this.deps.clearTimeout(handle);
      this.checkTimers.clear();
    };
  }

  /** Runs `checkReachability` unless a round is running; `asked` (a one-off check) then runs once it ends. */
  private runCheck(asked: boolean): void {
    if (this.checking) {
      this.checkAgain ||= asked;
      return;
    }
    this.checking = true;
    void this.checkReachability().finally(() => {
      this.checking = false;
      if (this.checkAgain) {
        this.checkAgain = false;
        this.runCheck(false);
      }
    });
  }

  /** A one-off round `ms` from now. */
  private checkIn(ms: number): void {
    // A round still running when the groups were detached asks for none.
    if (!this.attached) return;
    const handle = this.deps.setTimeout(() => {
      this.checkTimers.delete(handle);
      this.runCheck(true);
    }, ms);
    this.checkTimers.add(handle);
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
          ...(member.kind === 'node' && (member.hub || (profile && statuses[profile.id]?.version?.meshHub)) ? { hubCapable: true } : {}),
          ...(info ? { info } : {}),
          ...(member.kind === 'device' ? {
            online: self || reports.some((report) => report.connected.some((item) => item.deviceId === member.id)),
            ...(lastSeen ? { lastSeen } : {}),
          } : {}),
        };
      });
      // Hubs first: a joining device tries the invite's nodes in order.
      const inviteNodes = members.filter((member) => member.kind === 'node')
        .sort((a, b) => Number(Boolean(b.hub)) - Number(Boolean(a.hub)))
        .map((member) => ({ nodeId: member.id, name: member.name, urls: candidateUrls(group, member.info, member.id, { pinned: member.addresses }).filter(isShareableMeshAddress) }))
        .filter((node) => node.urls.length);
      const name = chain?.head.name ?? group.name;
      const invite = { groupId: group.groupId, name, nodes: inviteNodes };
      // A group this device is leaving invites no one.
      const invites = !group.leaving && inviteNodes.length > 0;
      const leaving = group.leaving;
      return {
        groupId: group.groupId, name, version: chain?.head.version ?? 0, deviceId: group.deviceId, members, pending: !chain,
        invite: invites ? encodeMeshInvite(invite) : '',
        inviteQr: invites ? encodeMeshInviteForQr(invite) : null,
        ...(leaving ? {
          leaving: {
            pendingNodes: leaving.pendingNodes.map((id) => {
              const profile = profiles.find((item) => item.mesh?.groupId === group.groupId && item.mesh.nodeId === id);
              return {
                id, name: leaving.nodeNames[id] || profile?.name || id,
                ...(profile ? { profileId: profile.id } : {}), phase: (profile ? statuses[profile.id]?.phase : undefined) ?? 'idle',
              };
            }),
          },
        } : {}),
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
      if (!group || group.leaving) return [];
      const name = storedChain(group)?.head.name ?? group.name;
      return requests.flatMap((request) => {
        if (seen.has(request.requestId) || request.expiresAt <= now) return [];
        seen.add(request.requestId);
        return [{ ...request, profileId, groupName: name }];
      });
    });
  }

  /**
   * The other devices of `profileId`'s group, each with the history key the
   * verified roster lists for it: their grants for that key need no approval
   * (the desktop's `autoGrantRecipients`).
   */
  autoGrantRecipients(profileId: string): ReadonlyMap<string, string> {
    const group = this.groupOf(this.profile(profileId)?.mesh?.groupId);
    const chain = group ? storedChain(group) : null;
    // Leaving: the approval no longer stands for this device.
    if (!group || !chain || group.leaving) return new Map();
    return new Map(chain.head.members.flatMap((member) => (
      member.kind === 'device' && member.id !== group.deviceId && member.historyKey ? [[member.id, member.historyKey] as const] : []
    )));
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
    const { group } = await this.editRoster(groupId, (chain, self) => ({
      members: [...chain.head.members.filter((member) => member.id !== nodeId),
        meshNodeMember({ publicKey: decodeBase64Url(nodePublicKey), name: profile.name || info.name, addedBy: self })],
    }), [profileId]);
    const withInfo = { ...group, nodeInfos: { ...group.nodeInfos, [nodeId]: nodeInfoDoc }, nodeUrls: { ...group.nodeUrls, [nodeId]: [profile.serverUrl] } };
    this.replaceGroup(withInfo);
    // The node opened a grant for the group key; this profile's own key still opens everything.
    const historyKey = storedChain(withInfo)?.head.members.find((member) => member.id === identity.deviceId)?.historyKey;
    if (!historyKey) throw new Error(t('mesh.keyMissing'));
    await this.deps.history.authorizeDevice(profileId, identity.deviceId, historyKey);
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
      const { group } = await this.editRoster(groupId, (chain, self) => ({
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

  /**
   * Leaves the group; the last device dissolves it (every node leaves). The
   * desktop's `leaveGroup`: the group is forgotten once the final roster
   * reached its nodes (every node when dissolving, any one when other
   * devices carry it on); until then it stays as leaving, with the member
   * key, and the roster goes out again whenever a pending node reconnects.
   * `forgetLeavingGroup` gives up on that.
   */
  async leaveGroup(groupId: string): Promise<void> {
    const stored = this.groupOf(groupId);
    if (!stored || !storedChain(stored)) {
      await this.forgetGroup(groupId);
      return;
    }
    if (stored.leaving) {
      await this.retryLeave(groupId);
      return;
    }
    let result: { group: StoredMeshGroup; confirmed: Set<string>; base: MeshChain };
    try {
      result = await this.editRoster(groupId, leaveEdit, this.connectedProfiles(groupId).map((profile) => profile.id));
    } catch (error) {
      // The newest roster already left this device out (the sync forgot the group).
      if (!this.groupOf(groupId)) return;
      throw error;
    }
    const nodes = result.base.head.members.filter((member) => member.kind === 'node').map((member) => ({ id: member.id, name: member.name }));
    const othersCarry = result.base.head.members.some((member) => member.kind === 'device' && member.id !== stored.deviceId);
    this.replaceGroup({ ...result.group, leaving: startLeave(nodes, othersCarry, result.confirmed, this.deps.now()) });
    await this.settleLeave(groupId, null);
  }

  /** Pushes a leaving device's final roster to its unconfirmed nodes now (the desktop's `retryLeave`). */
  async retryLeave(groupId: string): Promise<void> {
    const group = this.groupOf(groupId);
    if (!group?.leaving) return;
    const statuses = this.deps.links.statuses.get();
    for (const profile of this.profiles()) {
      if (profile.mesh?.groupId !== groupId || !group.leaving.pendingNodes.includes(profile.mesh.nodeId)) continue;
      if (statuses[profile.id]?.phase === 'open') await this.syncProfile(profile.id);
      else this.retryNode(profile.id);
    }
  }

  /**
   * Forgets a group this device is still leaving without waiting for its
   * nodes (the desktop's `forgetLeavingGroup`): they keep the old roster, and
   * this device in it, until another device or the recovery key changes it.
   */
  async forgetLeavingGroup(groupId: string): Promise<void> {
    if (this.groupOf(groupId)?.leaving) await this.forgetGroup(groupId);
  }

  /** A node's roster entry: pinned addresses, relay role, reachable through
   * a relay, hub (a hub always relays: its role is dropped). */
  async updateNode(groupId: string, nodeId: string, patch: { name?: string; addresses?: string[]; relay?: MeshRelayRole; relayTarget?: boolean; hub?: boolean }): Promise<void> {
    await this.editRoster(groupId, (chain) => ({
      members: chain.head.members.map((member) => {
        if (member.id !== nodeId || member.kind !== 'node') return member;
        const { hub, ...rest } = patch;
        const next: MeshMember = { ...member, ...rest };
        if (hub !== undefined) {
          if (hub) next.hub = true;
          else delete next.hub;
        }
        if (!next.addresses?.length) delete next.addresses;
        if (next.relay === 'allowed' || next.hub) delete next.relay;
        if (next.relayTarget !== false) delete next.relayTarget;
        return next;
      }),
    }));
  }

  /** Tries a node again: every path races again at once. */
  retryNode(profileId: string): void {
    this.paths.delete(profileId);
    const profile = this.profile(profileId);
    if (profile?.mesh) void this.race(profile, this.pathState(profileId));
    this.deps.links.connect(profileId);
  }

  // --- internals ---------------------------------------------------------------

  private async load(): Promise<void> {
    const [groups, prefs] = await Promise.all([
      this.deps.storage.kv.getJson(GROUPS_KEY).catch(() => null),
      this.deps.storage.kv.getJson(PREFS_KEY).catch(() => null),
    ]);
    const relay = (prefs as { relay?: unknown } | null)?.relay !== false;
    const loaded = normalizeStoredMeshGroups(groups);
    // Verified ahead, a document at a time: once in the state every reader
    // (reconcile, the path checks, the screens) verifies them synchronously,
    // which at start-up held the JS thread for about 250 ms in one go. Until
    // then the groups are not loaded, so nothing reads them.
    const pause = this.deps.yieldTurn ?? yieldTurn;
    for (const group of loaded) {
      await pause();
      await primeMeshGroup(group, pause);
    }
    this.state.set((state) => ({ ...state, loaded: true, groups: loaded, relay }));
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
    const identity = cachedDeviceIdentity(await this.deps.storage.secrets.get(deviceSecretKey(groupId)));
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
    leaving = false,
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
      id, name, serverUrl, mesh: { groupId, nodeId, ...(leaving ? { leaving: true as const } : {}) },
      credentials: { deviceSecret: identity.secretKey, ...pin, transportVerified: true },
    });
  }

  /**
   * Sends `group`'s chain to one node. It counts as confirmed only when the
   * node now holds that chain or one built on it: a node keeps its own chain
   * when that wins the fork rule, and then answers with the other head, which
   * is returned as `fork`. A node the final roster no longer lists drops the
   * group, which also confirms it.
   */
  private async pushChain(profileId: string, group: StoredMeshGroup): Promise<PushOutcome> {
    const chain = storedChain(group);
    if (!chain) return { confirmed: false };
    let answer: Record<string, unknown>;
    try {
      answer = await this.request(profileId, meshCommands.statePush(group.chain, Object.values(group.nodeInfos)));
    } catch {
      return { confirmed: false };
    }
    if (typeof answer.head === 'string' && answer.head === meshChainHead(chain)) return { confirmed: true };
    try {
      const state = parseMeshNodeState(await this.request(profileId, meshCommands.stateGet(group.groupId)));
      const remote = state.groups.find((item) => item.groupId === group.groupId)?.chain;
      if (!remote?.length) return { confirmed: !chain.head.members.some((member) => member.id === state.nodeId) };
      if (descendsFrom(remote, group.chain)) return { confirmed: true };
      return { confirmed: false, fork: remote };
    } catch {
      return { confirmed: false };
    }
  }

  /**
   * Sends the group's chain and node infos to every connected node of it (and
   * `extraProfileIds`). Returns the nodes that confirmed it and the chains of
   * those that kept another one; a node that answered neither catches up from
   * a device later (or, while this device leaves, from the next push).
   */
  private async pushToAll(group: StoredMeshGroup, extraProfileIds: string[] = []): Promise<{ confirmed: Set<string>; forks: MeshSignedDoc[][] }> {
    const ids = new Set([...this.connectedProfiles(group.groupId).map((profile) => profile.id), ...extraProfileIds]);
    const confirmed = new Set<string>();
    const forks: MeshSignedDoc[][] = [];
    await Promise.all([...ids].map(async (profileId) => {
      const outcome = await this.pushChain(profileId, group);
      const nodeId = this.profile(profileId)?.mesh?.nodeId;
      if (outcome.confirmed && nodeId) confirmed.add(nodeId);
      if (outcome.fork) forks.push(outcome.fork);
    }));
    return { confirmed, forks };
  }

  /**
   * The chain with `edit` applied on the newest version this device can see,
   * signed by this device, pushed to every connected node and stored. When a
   * node holds a chain that beats it, that chain is taken and `edit` applied
   * on it again (at most twice more). Returns the stored group, the nodes
   * that confirmed it and the chain `edit` was applied to.
   */
  private async editRoster(
    groupId: string,
    edit: (chain: MeshChain, self: string) => { members?: MeshMember[]; name?: string },
    extraProfileIds: string[] = [],
  ): Promise<{ group: StoredMeshGroup; confirmed: Set<string>; base: MeshChain }> {
    for (let attempt = 0; ; attempt += 1) {
      for (const profile of this.connectedProfiles(groupId)) await this.syncProfile(profile.id);
      const group = this.groupOf(groupId);
      const chain = group ? storedChain(group) : null;
      // A group this device is leaving takes no other edit: its stored roster no longer lists this device.
      if (!group || !chain || group.leaving) throw new Error(t('mesh.groupMissing'));
      const identity = await this.identityOf(groupId);
      const change = edit(chain, identity.deviceId);
      const docs = appendMeshRoster(chain, { signerSecretKey: decodeBase64Url(identity.secretKey), ...change });
      const next = { ...group, chain: docs, name: change.name ?? group.name };
      const { confirmed, forks } = await this.pushToAll(next, extraProfileIds);
      const winner = forks.length && attempt < 2 ? this.winningChain(group, forks) : null;
      if (winner) {
        // Lost to a chain this device had not seen: take it and edit again.
        this.replaceGroup(winner);
        continue;
      }
      this.replaceGroup(next);
      return { group: next, confirmed, base: chain };
    }
  }

  /** `group` with the best of `forks` when one beats its chain (the fork rule), else null. */
  private winningChain(group: StoredMeshGroup, forks: MeshSignedDoc[][]): StoredMeshGroup | null {
    let best = storedChain(group);
    let winner: StoredMeshGroup | null = null;
    for (const docs of forks) {
      const candidate = storedChain({ ...group, chain: docs });
      if (!candidate || (best && !meshChainWins(candidate, best))) continue;
      best = candidate;
      winner = { ...group, chain: candidate.docs, name: candidate.head.name };
    }
    return winner;
  }

  /** Records that node `nodeId` confirmed this device's final roster, and
   * forgets the group once the leave is delivered (the desktop's `settleLeave`). */
  private async settleLeave(groupId: string, nodeId: string | null): Promise<void> {
    const group = this.groupOf(groupId);
    if (!group?.leaving) return;
    const leaving = nodeId ? confirmLeave(group.leaving, nodeId) : group.leaving;
    if (leaveDelivered(leaving)) {
      await this.forgetGroup(groupId);
      return;
    }
    if (leaving !== group.leaving) this.replaceGroup({ ...group, leaving });
  }

  /**
   * A pending node of a group this device is leaving only needs the final
   * roster. A node that kept a chain beating it gets the leave applied again
   * on that chain, and the leave starts over from it: nodes that confirmed
   * the lost roster need the new one too.
   */
  private async deliverLeave(profileId: string, stored: StoredMeshGroup, nodeId: string): Promise<void> {
    const leaving = stored.leaving;
    if (!leaving?.pendingNodes.includes(nodeId)) return;
    const outcome = await this.pushChain(profileId, stored);
    if (outcome.confirmed) {
      await this.settleLeave(stored.groupId, nodeId);
      return;
    }
    const winner = outcome.fork ? this.winningChain(stored, [outcome.fork]) : null;
    const chain = winner ? storedChain(winner) : null;
    if (!winner || !chain) return;
    // The winning roster has already let this device go there.
    if (!chain.head.members.some((member) => member.id === stored.deviceId && member.kind === 'device')) {
      await this.settleLeave(stored.groupId, nodeId);
      return;
    }
    const identity = await this.identityOf(stored.groupId);
    const docs = appendMeshRoster(chain, { signerSecretKey: decodeBase64Url(identity.secretKey), ...leaveEdit(chain, identity.deviceId) });
    const next: StoredMeshGroup = { ...winner, chain: docs };
    const nodes = chain.head.members.filter((member) => member.kind === 'node').map((member) => ({ id: member.id, name: member.name }));
    const othersCarry = chain.head.members.some((member) => member.kind === 'device' && member.id !== stored.deviceId);
    const again = await this.pushChain(profileId, next);
    this.replaceGroup({ ...next, leaving: startLeave(nodes, othersCarry, new Set(again.confirmed ? [nodeId] : []), leaving.at) });
    await this.settleLeave(stored.groupId, null);
  }

  private async forgetGroup(groupId: string): Promise<void> {
    // The record goes first: removing a profile reconciles, which would make
    // a leaving group's pending nodes again.
    this.state.set((state) => ({ ...state, groups: state.groups.filter((item) => item.groupId !== groupId) }));
    for (const profile of this.profiles()) {
      if (profile.mesh?.groupId === groupId) await this.deps.backends.removeMeshNode(profile.id);
    }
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
      if (stored.leaving) {
        // No merge, join requests or presence: the node only needs the final roster.
        await this.deliverLeave(profileId, stored, profile.mesh.nodeId);
        return;
      }
      const state = parseMeshNodeState(await this.request(profileId, meshCommands.stateGet()));
      if (state.nodeId !== profile.mesh.nodeId) {
        // The invite named the node; the node's own answer wins.
        await this.deps.backends.update(profileId, { mesh: { ...profile.mesh, nodeId: state.nodeId } });
      }
      const remote = state.groups.find((item) => item.groupId === stored.groupId);
      const outcome = perfTime('mesh merge', () => mergeNodeState(stored, { nodeId: state.nodeId, nodeInfo: state.nodeInfo, chain: remote?.chain, nodeInfos: remote?.nodeInfos }, meshVerifiers));
      let group = outcome.group;
      const remembered = profile.mesh.via ? null : rememberUrl(group, state.nodeId, profile.serverUrl);
      if (remembered) group = remembered;
      if (outcome.removed) {
        this.emit({ kind: 'removed', groupName: group.name });
        await this.forgetGroup(group.groupId);
        return;
      }
      if (outcome.changed || remembered) this.replaceGroup(group);
      // New addresses (a hub hands out every node's latest info) are tried
      // at once: nodes not open race again, relayed ones measure again.
      if (Object.entries(group.nodeInfos).some(([nodeId, doc]) => stored.nodeInfos[nodeId]?.body !== doc.body)) this.rePath(group.groupId);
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
      if (group.leaving) {
        this.reconcileLeaving(group, chain, profiles);
        continue;
      }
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
          if (existing.mesh?.leaving) {
            const { leaving: _leaving, ...node } = existing.mesh;
            patch.mesh = node;
          }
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
   * A group this device is leaving keeps a profile, marked `leaving`, for each
   * node that has not confirmed the final roster, and only for those: a
   * confirmed node closes this device's sockets (4401). The final roster of
   * a dissolved group lists no node, so a missing profile is made again from
   * the latest roster that listed the node, its stored info and addresses.
   */
  private reconcileLeaving(group: StoredMeshGroup, chain: MeshChain, profiles: BackendProfile[]): void {
    const leaving = group.leaving;
    if (!leaving) return;
    const pending = new Set(leaving.pendingNodes);
    for (const profile of profiles) {
      if (profile.mesh?.groupId !== group.groupId) continue;
      if (!pending.has(profile.mesh.nodeId)) void this.deps.backends.removeMeshNode(profile.id);
      else if (!profile.mesh.leaving) void this.deps.backends.update(profile.id, { mesh: { ...profile.mesh, leaving: true } });
    }
    for (const nodeId of pending) {
      if (profiles.some((profile) => profile.mesh?.groupId === group.groupId && profile.mesh.nodeId === nodeId)) continue;
      const key = `${group.groupId}/${nodeId}`;
      if (this.creating.has(key)) continue;
      const member = [...chain.bodies].reverse().flatMap((body) => body.members).find((item) => item.id === nodeId && item.kind === 'node');
      const doc = group.nodeInfos[nodeId];
      if (!member || !doc) continue;
      let info: MeshNodeInfo;
      try {
        info = meshVerifiers.nodeInfo(doc, member.publicKey);
      } catch {
        continue;
      }
      const url = candidateUrls(group, info, nodeId, { pinned: member.addresses })[0];
      if (!url) continue;
      this.creating.add(key);
      void (async () => {
        const seed = await this.historySeed(group.groupId);
        try {
          const identity = await this.identityOf(group.groupId);
          // Confirmed or forgotten meanwhile: nothing to deliver any more.
          if (!this.groupOf(group.groupId)?.leaving?.pendingNodes.includes(nodeId)) return;
          await this.addNodeProfile(group.groupId, nodeId, leaving.nodeNames[nodeId] || member.name, url, identity, seed, {
            encryptionProtocol: info.transportProtocol, encryptionPublicKey: info.transportPublicKey,
          }, true);
        } finally {
          seed.fill(0);
        }
      })().catch(() => undefined).finally(() => { this.creating.delete(key); });
    }
  }

  /**
   * Getting to a node by the fastest way that works (TodeX_protocol
   * `meshPaths`): its direct addresses and a relay through every other node
   * of the group are probed together. A node that is not open races them
   * and moves to the first that answers as that node; an open one measures
   * them every minute and moves to one clearly faster. Relay tickets are
   * renewed before they expire.
   */
  /** One round of it; the timer runs it every few seconds. */
  async checkReachability(): Promise<void> {
    const now = this.deps.now();
    const statuses = this.deps.links.statuses.get();
    for (const profile of this.profiles()) {
      const mesh = profile.mesh;
      if (!mesh) continue;
      const state = this.pathState(profile.id);
      const phase = statuses[profile.id]?.phase;
      if (phase === 'open') {
        state.notOpenSince = null;
        // Leaving: the node only takes the final roster; no path measures.
        if (mesh.leaving) continue;
        const expiry = meshRelayExpiry(profile.serverUrl);
        if (mesh.via && expiry !== null && expiry - now < RELAY_RENEW_MS) {
          const renewed = (await this.candidates(profile)).find((path) => path.via === mesh.via);
          if (renewed) await this.moveTo(profile, renewed.url, renewed.via);
          continue;
        }
        // A node that opened through a relay is measured at once rather than a
        // minute later: a relay is often what a cold start or a reconnect kept
        // from before, while the node's own address now answers.
        const due = now - state.measuredAt >= MESH_PATH_MEASURE_MS || (Boolean(mesh.via) && !state.measuredSinceOpen);
        if (!state.busy && due) {
          state.measuredSinceOpen = true;
          void this.measure(profile, state);
        }
        continue;
      }
      state.measuredSinceOpen = false;
      if (phase !== 'error' && phase !== 'closed' && phase !== 'connecting') continue;
      if (state.notOpenSince === null) {
        state.notOpenSince = now;
        this.checkIn(RACE_AFTER_MS);
      }
      // The link's own first attempt gets a moment before the paths race.
      if (now - state.notOpenSince < RACE_AFTER_MS || state.busy || now - state.racedAt < RACE_AGAIN_MS) continue;
      void this.race(profile, state);
    }
  }

  /** Tries a group's nodes again after new addresses arrived. */
  private rePath(groupId: string): void {
    const statuses = this.deps.links.statuses.get();
    if (this.groupOf(groupId)?.leaving) return;
    for (const profile of this.profiles()) {
      if (profile.mesh?.groupId !== groupId) continue;
      const phase = statuses[profile.id]?.phase;
      const state = this.pathState(profile.id);
      if (phase === 'open') {
        if (profile.mesh.via) void this.measure(profile, state);
      } else if (phase === 'error' || phase === 'closed' || phase === 'connecting') {
        void this.race(profile, state);
      }
    }
  }

  private pathState(profileId: string): PathState {
    let state = this.paths.get(profileId);
    if (!state) {
      state = { samples: new Map(), busy: false, notOpenSince: null, racedAt: 0, measuredAt: this.deps.now(), switchedAt: 0, measuredSinceOpen: false };
      this.paths.set(profileId, state);
    }
    return state;
  }

  /** Races every path; moves to the first that answers unless it is the one in use, which then reconnects now. */
  private async race(profile: BackendProfile, state: PathState): Promise<void> {
    const mesh = profile.mesh;
    if (!mesh || state.busy) return;
    state.busy = true;
    state.racedAt = this.deps.now();
    try {
      const winner = await raceMeshPaths(await this.candidates(profile), (path) => this.probe(mesh.nodeId, path), (path, ms) => {
        state.samples.set(path.key, addMeshPathSample(state.samples.get(path.key), ms));
      });
      this.perfPaths('race', profile, state, winner?.path.key);
      const current = this.profile(profile.id);
      if (!winner || !current?.mesh || this.deps.links.statuses.get()[current.id]?.phase === 'open') return;
      // Not a move between working paths: the cooldown does not start. The
      // same relay with a ticket that has expired (the app was not running to
      // renew it, which happens only while the link is open) moves to the
      // winner's fresh ticket: the relay refuses the old one.
      const expiry = current.mesh.via ? meshRelayExpiry(current.serverUrl) : null;
      const staleTicket = expiry !== null && expiry - this.deps.now() < RELAY_RENEW_MS;
      if (winner.path.key !== meshPathKeyOf(current.serverUrl, current.mesh.via) || staleTicket) {
        await this.moveTo(current, winner.path.url, winner.path.via);
      } else {
        this.deps.links.connect(current.id);
      }
    } finally {
      state.busy = false;
    }
  }

  /** Measures every path of an open node and moves to one clearly faster. */
  private async measure(profile: BackendProfile, state: PathState): Promise<void> {
    const mesh = profile.mesh;
    if (!mesh || state.busy) return;
    state.busy = true;
    state.measuredAt = this.deps.now();
    try {
      const candidates = await this.candidates(profile);
      await Promise.all(candidates.map(async (path) => {
        state.samples.set(path.key, addMeshPathSample(state.samples.get(path.key), await this.probe(mesh.nodeId, path)));
      }));
      // Paths that are gone (an address or relay left the group) stop counting.
      const keys = new Set(candidates.map((path) => path.key));
      for (const key of state.samples.keys()) if (!keys.has(key)) state.samples.delete(key);
      const current = this.profile(profile.id);
      if (!current?.mesh) return;
      const now = this.deps.now();
      const key = pickMeshPath({ currentKey: meshPathKeyOf(current.serverUrl, current.mesh.via), samples: state.samples, now, lastSwitchAt: state.switchedAt });
      this.perfPaths('measure', profile, state, key);
      const next = key ? candidates.find((path) => path.key === key) : undefined;
      if (!next) return;
      state.switchedAt = now;
      await this.moveTo(current, next.url, next.via);
    } finally {
      state.busy = false;
    }
  }

  /**
   * With the probe on, `[perf] mesh <race|measure> <node>: <path>=<ms>… -> <path>`:
   * each path's latency (x: no answer) and the one moved to, if any.
   */
  private perfPaths(label: string, profile: BackendProfile, state: PathState, picked: string | null | undefined): void {
    if (!PERF_PROBE) return;
    const paths = [...state.samples].map(([key, samples]) => `${key}=${meshPathLatency(samples) ?? 'x'}`).join(' ');
    perfNote(`mesh ${label} ${profile.name}: ${paths}${picked ? ` -> ${picked}` : ''}`);
  }

  /** Real elapsed time: what is compared is how fast a path answers. */
  private probe(nodeId: string, path: MeshPath): Promise<number | null> {
    return probeMeshPath(path.url, nodeId, { fetchImpl: this.deps.fetchImpl, now: () => Date.now() });
  }

  /** The ways to reach `profile`'s node: its addresses, and a relay through each other node of its group at that node's direct address. */
  private async candidates(profile: BackendProfile): Promise<MeshPath[]> {
    const mesh = profile.mesh;
    const group = this.groupOf(mesh?.groupId);
    const chain = group ? storedChain(group) : null;
    if (!mesh || !group || !chain) return [];
    const infos = nodeInfosOf(group, chain);
    const urlsOf = (nodeId: string) => {
      const member = chain.head.members.find((item) => item.id === nodeId);
      return candidateUrls(group, infos.get(nodeId), nodeId, { pinned: member?.addresses }).filter((url) => /^https?:\/\//.test(url));
    };
    // A group this device is leaving relays through none of its nodes.
    const relays = group.leaving ? [] : this.profiles()
      .filter((item) => item.id !== profile.id && item.mesh?.groupId === mesh.groupId && item.mesh.nodeId !== mesh.nodeId)
      .flatMap((item) => {
        const url = item.mesh!.via || !/^https?:\/\//.test(item.serverUrl) ? urlsOf(item.mesh!.nodeId)[0] : item.serverUrl;
        return url ? [{ nodeId: item.mesh!.nodeId, url }] : [];
      });
    const identity = relays.length && this.state.get().relay ? await this.identityOf(mesh.groupId) : null;
    const now = this.deps.now();
    const ticketFor = (relayNodeId: string) => {
      if (!identity) throw new Error(t('mesh.keyMissing'));
      // Each ticket is an Ed25519 signature in plain JavaScript; a race or a
      // measure asks for one per relay, so a recent one is used again.
      const id = `${identity.deviceId}\0${relayNodeId}\0${mesh.nodeId}`;
      const kept = this.tickets.get(id);
      if (kept && kept.expiresAt - now > RELAY_TICKET_REUSE_MS) return kept.ticket;
      const expiresAt = now + RELAY_TICKET_MS;
      const ticket = meshRelayTicket({ deviceSecretKey: decodeBase64Url(identity.secretKey), deviceId: identity.deviceId, relayNodeId, targetNodeId: mesh.nodeId, expiresAt });
      this.tickets.set(id, { ticket, expiresAt });
      return ticket;
    };
    return meshPathCandidates({
      chain, targetNodeId: mesh.nodeId, urls: urlsOf(mesh.nodeId), relays, relayEnabled: Boolean(identity), ticketFor,
    });
  }

  private async moveTo(profile: BackendProfile, serverUrl: string, via?: string): Promise<void> {
    const { via: _via, ...node } = profile.mesh as BackendMeshNode;
    perfNote(`mesh move ${profile.name} -> ${via ? `relay:${via}` : 'direct'}`);
    // The same key and pin: only the address (and the relay) changes.
    await this.deps.backends.update(profile.id, {
      serverUrl, mesh: via ? { ...node, via } : node,
      deviceSecret: profile.deviceSecret, encryptionProtocol: profile.encryptionProtocol,
      encryptionPublicKey: profile.encryptionPublicKey, transportVerified: profile.transportVerified,
    });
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
