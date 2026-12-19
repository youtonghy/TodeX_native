import { normalizeBackendConnectionProfiles } from '@todex/protocol/mobileParity';
import { createRequestId, normalizeServerUrl, type BackendConnectionProfile } from '@todex/protocol/todex';
import { keyValueStore, secretStore, type KeyValueStore, type SecretStore } from '../platform/storage';
import { createStore, type Store } from './store';

/** A backend reached as a node of a device group (TodeX_backend
 * docs/mesh-v1.md), as on the desktop: `via` names the node relaying it.
 * `leaving`: this device is leaving the group and the node has not confirmed
 * the final roster yet; the profile stays only to deliver it. */
export type BackendMeshNode = { groupId: string; nodeId: string; via?: string; leaving?: true };

/** A backend this device knows, as on the desktop (`session/backendColors.ts`). */
export type BackendProfile = BackendConnectionProfile & { labelColor?: string; mesh?: BackendMeshNode };

export function normalizeBackendMeshNode(value: unknown): BackendMeshNode | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as { groupId?: unknown; nodeId?: unknown; via?: unknown; leaving?: unknown };
  if (typeof raw.groupId !== 'string' || typeof raw.nodeId !== 'string') return undefined;
  return {
    groupId: raw.groupId, nodeId: raw.nodeId,
    ...(typeof raw.via === 'string' ? { via: raw.via } : {}),
    ...(raw.leaving === true ? { leaving: true as const } : {}),
  };
}

/** What device pairing pins, written in one update (`transportVerified` set). */
export type PairingCredentials = Pick<BackendProfile, 'deviceSecret' | 'encryptionProtocol' | 'encryptionPublicKey' | 'transportVerified'>;

export const UNPAIRED_TRANSPORT = {
  deviceSecret: '',
  encryptionProtocol: 'none',
  encryptionPublicKey: '',
  transportVerified: false,
} as const satisfies PairingCredentials;

export const BACKEND_LABEL_COLORS = ['#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4'] as const;

export function normalizeBackendLabelColor(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : undefined;
}

/** The saved colour, or one picked from the id (same hash as the desktop, so a backend gets the same default colour). */
export function backendLabelColor(profile: BackendProfile): string {
  const saved = normalizeBackendLabelColor(profile.labelColor);
  if (saved) return saved;
  let hash = 0;
  for (const character of profile.id) hash = (Math.imul(hash, 31) + character.charCodeAt(0)) >>> 0;
  return BACKEND_LABEL_COLORS[hash % BACKEND_LABEL_COLORS.length];
}

/** Paired: a device key and a transport key verified by pairing. Anything else must pair (again) before it can connect. */
/** A backend paired on its own (Settings → Backend connections), not a node a
 * group added (Settings → Backend groups). */
export function isPointToPoint(profile: Pick<BackendProfile, 'mesh'>): boolean {
  return !profile.mesh;
}

/** Shown with its conversations, in the pickers and on the backend pages: not
 * a node of a group this device is leaving (its profile only delivers the
 * final roster). */
export function isListed(profile: Pick<BackendProfile, 'mesh'>): boolean {
  return !profile.mesh?.leaving;
}

export function isPaired(profile: BackendProfile): boolean {
  return Boolean(profile.deviceSecret) && profile.transportVerified && profile.encryptionProtocol !== 'none';
}

/** Applies a patch; a new origin drops the device key and the transport pin unless the patch sets them itself. */
export function patchProfile(profile: BackendProfile, patch: Partial<BackendProfile>, now: number): BackendProfile {
  const originChanged = patch.serverUrl !== undefined
    && normalizeServerUrl(profile.serverUrl) !== normalizeServerUrl(patch.serverUrl);
  return {
    ...profile,
    ...(originChanged ? UNPAIRED_TRANSPORT : {}),
    ...patch,
    ...(patch.serverUrl !== undefined ? { serverUrl: normalizeServerUrl(patch.serverUrl) } : {}),
    id: profile.id,
    updatedAt: now,
  };
}

export type BackendsState = {
  hydrated: boolean;
  profiles: BackendProfile[];
  /** Why loading the saved backends failed, if it did. */
  loadError?: string;
};

const PROFILES_KEY = 'backends.v1';
const deviceSecretKey = (id: string) => `todex.deviceSecret.v1.${id}`;

/** Removal hook for other per-backend state (history keys, caches). */
export type BackendRemovedListener = (id: string) => Promise<void>;

export class BackendStore {
  readonly state: Store<BackendsState> = createStore<BackendsState>({ hydrated: false, profiles: [] });
  private readonly removedListeners = new Set<BackendRemovedListener>();
  /** The secret last written for each profile, so unchanged keys are not rewritten. */
  private readonly savedSecrets = new Map<string, string>();
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly storage: { kv: KeyValueStore; secrets: SecretStore } = { kv: keyValueStore, secrets: secretStore },
    private readonly now: () => number = Date.now,
  ) {}

  get profiles(): BackendProfile[] {
    return this.state.get().profiles;
  }

  profile(id: string): BackendProfile | undefined {
    return this.profiles.find((profile) => profile.id === id);
  }

  onRemoved(listener: BackendRemovedListener): () => void {
    this.removedListeners.add(listener);
    return () => { this.removedListeners.delete(listener); };
  }

  /** Loads the saved backends; a storage failure leaves the list empty, records why, and blocks every save
   * until a retry loads them (a save then would overwrite the saved backends and delete their keys). */
  async hydrate(): Promise<void> {
    this.savedSecrets.clear();
    try {
      await this.load();
    } catch (error) {
      this.savedSecrets.clear();
      this.state.set({ hydrated: true, profiles: [], loadError: error instanceof Error ? error.message : String(error) });
    }
  }

  private async load(): Promise<void> {
    const raw = await this.storage.kv.getJson(PROFILES_KEY);
    const rawItems = Array.isArray(raw) ? raw : [];
    const normalized = normalizeBackendConnectionProfiles(rawItems, this.now());
    const rawById = new Map<string, { labelColor?: unknown; mesh?: unknown }>();
    for (const entry of rawItems) {
      if (entry && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string') {
        rawById.set((entry as { id: string }).id, entry as { labelColor?: unknown; mesh?: unknown });
      }
    }
    const secrets = await Promise.all(normalized.map((profile) => this.storage.secrets.get(deviceSecretKey(profile.id))));
    const profiles: BackendProfile[] = normalized.map((profile, index) => {
      const item = rawById.get(profile.id);
      const deviceSecret = secrets[index] ?? '';
      this.savedSecrets.set(profile.id, deviceSecret);
      const labelColor = normalizeBackendLabelColor(item?.labelColor);
      const mesh = normalizeBackendMeshNode(item?.mesh);
      const extra = { ...(labelColor ? { labelColor } : {}), ...(mesh ? { mesh } : {}) };
      // A pin without its device key cannot connect; keep the profile, unpaired.
      return deviceSecret
        ? { ...profile, deviceSecret, ...extra }
        : { ...profile, ...UNPAIRED_TRANSPORT, ...extra };
    });
    this.state.set({ hydrated: true, profiles });
  }

  /** Adds an unpaired backend; a new backend never inherits another's key or pin. */
  async add(input: { name: string; serverUrl: string }): Promise<BackendProfile> {
    const { loadError } = this.state.get();
    if (loadError) throw new Error(loadError);
    const now = this.now();
    const serverUrl = normalizeServerUrl(input.serverUrl);
    const profile: BackendProfile = {
      id: createRequestId('backend'),
      name: input.name.trim() || hostOf(serverUrl),
      serverUrl,
      authToken: '',
      tenantId: 'local',
      ...UNPAIRED_TRANSPORT,
      createdAt: now,
      updatedAt: now,
    };
    this.setProfiles((profiles) => [...profiles, profile]);
    await this.persist();
    return profile;
  }

  /**
   * Adds a node of a device group with the credentials the group gives it
   * (its member key and the node's verified transport key). The caller picks
   * the id, so the node's history key can be stored under it first.
   */
  async addMeshNode(input: { id: string; name: string; serverUrl: string; mesh: BackendMeshNode; credentials: PairingCredentials }): Promise<BackendProfile> {
    const { loadError } = this.state.get();
    if (loadError) throw new Error(loadError);
    const now = this.now();
    const serverUrl = normalizeServerUrl(input.serverUrl);
    const profile: BackendProfile = {
      id: input.id,
      name: input.name.trim() || hostOf(serverUrl),
      serverUrl,
      authToken: '',
      tenantId: 'local',
      ...input.credentials,
      mesh: input.mesh,
      createdAt: now,
      updatedAt: now,
    };
    this.setProfiles((profiles) => [...profiles.filter((item) => item.id !== profile.id), profile]);
    await this.persist();
    return profile;
  }

  /** Removes a group node's profile even when it is the last one (leaving a group). */
  async removeMeshNode(id: string): Promise<void> {
    if (!this.profiles.some((profile) => profile.id === id && profile.mesh)) return;
    this.setProfiles((profiles) => profiles.filter((profile) => profile.id !== id));
    await this.persist();
    await Promise.all([...this.removedListeners].map((listener) => listener(id)));
  }

  async update(id: string, patch: Partial<BackendProfile>): Promise<void> {
    this.setProfiles((profiles) => profiles.map((profile) => (profile.id === id ? patchProfile(profile, patch, this.now()) : profile)));
    await this.persist();
  }

  /** Pins what pairing verified, in one update. */
  applyPairing(id: string, credentials: PairingCredentials): Promise<void> {
    return this.update(id, credentials);
  }

  /** A point-to-point backend can always go, the last one too; a group node
   * goes only with its group (`removeMeshNode`). */
  canRemove(id: string): boolean {
    return this.profiles.some((profile) => profile.id === id && isPointToPoint(profile));
  }

  /** Removes a point-to-point backend and forgets its device key and every per-backend secret. */
  async remove(id: string): Promise<void> {
    if (!this.canRemove(id)) return;
    this.setProfiles((profiles) => profiles.filter((profile) => profile.id !== id));
    await this.persist();
    await Promise.all([...this.removedListeners].map((listener) => listener(id)));
  }

  private setProfiles(update: (profiles: BackendProfile[]) => BackendProfile[]): void {
    this.state.set((state) => ({ ...state, profiles: update(state.profiles) }));
  }

  /** Writes the profiles without keys, then each changed key; saves run one after another. */
  private persist(): Promise<void> {
    if (this.state.get().loadError) return Promise.reject(new Error(this.state.get().loadError));
    const run = this.saving.then(async () => {
      const profiles = this.profiles;
      await this.storage.kv.setJson(PROFILES_KEY, profiles.map(({ deviceSecret: _secret, authToken: _token, ...rest }) => rest));
      const live = new Set(profiles.map((profile) => profile.id));
      for (const profile of profiles) {
        if (this.savedSecrets.get(profile.id) === profile.deviceSecret) continue;
        if (profile.deviceSecret) await this.storage.secrets.set(deviceSecretKey(profile.id), profile.deviceSecret);
        else await this.storage.secrets.remove(deviceSecretKey(profile.id));
        this.savedSecrets.set(profile.id, profile.deviceSecret);
      }
      for (const id of [...this.savedSecrets.keys()]) {
        if (live.has(id)) continue;
        await this.storage.secrets.remove(deviceSecretKey(id));
        this.savedSecrets.delete(id);
      }
    });
    // A failed save surfaces to its caller; the next save still runs.
    this.saving = run.catch(() => undefined);
    return run;
  }
}

function hostOf(serverUrl: string): string {
  try {
    return new URL(serverUrl).host || serverUrl;
  } catch {
    return serverUrl;
  }
}

/** The app's backends (one per process). */
export const backends = new BackendStore();
