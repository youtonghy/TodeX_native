import { sha256 } from '@noble/hashes/sha2.js';
import { decodeBase64Url, encodeBase64Url } from '@todex/protocol/deviceAuth';
import {
  generateHistoryRecipientKeyPair,
  historyRecipientId,
  historyRecipientKeyPairFromSeed,
} from '@todex/protocol/historyCrypto';
import {
  HISTORY_ACCESS_REVOKED,
  HISTORY_CLIENT_UPGRADE_REQUIRED,
  HISTORY_ENCRYPTION_UPDATED,
  HISTORY_KEY_REQUIRED,
  HISTORY_READ_ONLY,
  HISTORY_STORAGE_LOW,
  HistoryDecryptor,
  historyCommands,
  historyUpdateReaction,
  historyWrapsBatchFetcher,
  historyWrapsFetcher,
  parseHistoryEncryptionState,
  parseHistoryEncryptionUpdate,
  rewrapHistoryKeys,
  type HistoryCommandFrame,
  type HistoryEncryptionState,
  type HistoryGrant,
  type HistoryRewrapProgress,
  type HistoryWrapsBatchFetcher,
} from '@todex/protocol/historyEncryption';
import { parseRecoveryKey, recoveryQrPayload, recoveryWordsFromSeed } from '@todex/protocol/recoveryKey';
import { inflateSync } from 'fflate';
import { t } from '../i18n';
import { keyValueStore, secretStore, type KeyValueStore, type SecretStore } from '../platform/storage';
import type { BackendStore } from './backends';
import { ProtocolCommandError } from './commands';
import type { LinkEvents, LinkHandle } from './link';
import type { HistoryTailCache } from './historyCache';
import { createStore, type Store } from './store';
import { perfTime } from '../dev/jsBlockProbe';

export type HistoryView = {
  status: 'idle' | 'loading' | 'ready' | 'unavailable';
  state?: HistoryEncryptionState;
  /** This device's recipient id on that backend. */
  localRid?: string;
  /** Why the backend's encryption state could not be read. */
  error?: string;
  /** Why this device's history key could not be loaded or created. */
  keyError?: string;
  /** What kind of failure `keyError` is: only a missing or corrupt seed is
   * fixed by regenerating the key (`canResetKey`). */
  keyErrorKind?: HistoryKeyErrorKind;
  /** Revoked devices neither register nor run history actions until restored. */
  accessRevoked: boolean;
};

/**
 * `missing`: this device registered a key on the backend before, but its
 * seed is gone; `corrupt`: the stored seed does not decode to 32 bytes;
 * `storage`: the secret store could not be read (iOS keeps the keychain shut
 * while the device is locked), which a later read may get past; `other`:
 * anything else, such as a command that failed on the way.
 */
export type HistoryKeyErrorKind = 'missing' | 'corrupt' | 'storage' | 'other';

/** A failure reading this device's history seed, with its kind. */
export class HistoryKeyError extends Error {
  constructor(readonly kind: HistoryKeyErrorKind, message: string) {
    super(message);
    this.name = 'HistoryKeyError';
  }
}

function keyErrorOf(error: unknown): { keyError: string; keyErrorKind: HistoryKeyErrorKind } {
  return {
    keyError: error instanceof Error ? error.message : t('history.keyFailed'),
    keyErrorKind: error instanceof HistoryKeyError ? error.kind : 'other',
  };
}

/**
 * Regenerating the key is offered only when the seed itself is lost or
 * damaged: a locked keychain or a failed request would replace a key that is
 * still good, and history wrapped for it would then need a new grant.
 */
export function canResetKey(view: HistoryView | undefined): boolean {
  return Boolean(view && !view.accessRevoked && (view.keyErrorKind === 'missing' || view.keyErrorKind === 'corrupt'));
}

export type RecoveryKeyDraft = { seed: Uint8Array; words: string[]; qrPayload: string };

/** Readable text for the error codes history encryption introduces. */
export function historyErrorMessage(code: string): string | null {
  if (code === HISTORY_CLIENT_UPGRADE_REQUIRED) return t('history.clientUpgradeRequired');
  if (code === HISTORY_STORAGE_LOW) return t('history.storageLow');
  if (code === HISTORY_ACCESS_REVOKED) return t('history.accessRevoked');
  if (code === HISTORY_READ_ONLY) return t('history.readOnlyError');
  if (code === HISTORY_KEY_REQUIRED) return t('history.keyRequired');
  return null;
}

/** No unrevoked recovery recipient: losing every device would lose the history. */
export function recoveryMissing(view: HistoryView | undefined): boolean {
  return view?.status === 'ready' && !view.accessRevoked
    && !view.state?.recipients.some((recipient) => recipient.kind === 'recovery' && !recipient.revokedAt);
}

/** This device already asked another device for older history. */
export function grantPending(view: HistoryView | undefined): boolean {
  return Boolean(view?.localRid && view.state?.grants.some((grant) => grant.rid === view.localRid && grant.status === 'pending'));
}

/**
 * Other devices waiting for this one to share older history (the desktop
 * panel's `incoming`): a revoked device, or one without its own key, has
 * nothing to share.
 */
export function incomingGrants(view: HistoryView | undefined): HistoryGrant[] {
  if (view?.status !== 'ready' || view.accessRevoked || !view.localRid || view.keyError) return [];
  return view.state?.grants.filter((grant) => grant.status === 'pending' && grant.rid !== view.localRid) ?? [];
}

/** One authorization's progress; an interrupted run keeps its cursor and resumes from it. */
export type GrantRun = { running: boolean; progress: HistoryRewrapProgress; error?: string };
export const grantRunKey = (backendId: string, grantId: string) => `${backendId}:${grantId}`;

export type HistoryLinks = {
  link: (id: string) => LinkHandle | undefined;
  listen: (events: LinkEvents) => () => void;
};

export type UnlockListener = (backendId: string, conversationIds?: readonly string[]) => void;

const ridOf = (publicKey: Uint8Array) => encodeBase64Url(historyRecipientId(publicKey));
const seedKey = (backendId: string) => `todex.historySeed.v1.${backendId}`;
const DISMISSED_NOTICES_KEY = 'history.recoveryNoticeDismissed.v1';
/** The recipient id this device last registered per backend (public data):
 * tells a lost seed from a first connect, and names the key a reset replaces. */
const LOCAL_RIDS_KEY = 'history.localRids.v1';
/** Pushed updates arrive in bursts (one per grant batch); they are folded. */
const UPDATE_FOLD_MS = 250;
const IDLE_VIEW: HistoryView = { status: 'idle', accessRevoked: false };
/** How often a device waiting for a grant re-reads the state (a phone can miss the push). */
export const GRANT_WATCH_MS = 15_000;

/**
 * End-to-end history keys per backend (the desktop's `useHistoryEncryption`):
 * one X-Wing seed per backend kept in the secret store and registered on
 * every connect, a decryptor for pages, live events and titles, and the
 * recovery-key and grant actions. Pushed `history.encryption.updated` frames
 * re-read the state and unlock what new wraps cover.
 */
export class HistoryKeys {
  readonly views: Store<Record<string, HistoryView>> = createStore<Record<string, HistoryView>>({});
  readonly dismissedNotices: Store<string[]> = createStore<string[]>([]);
  /** Authorizations of other devices' requests, by `grantRunKey`. */
  readonly grantRuns: Store<Record<string, GrantRun>> = createStore<Record<string, GrantRun>>({});
  private readonly grantControllers = new Map<string, AbortController>();
  private readonly decryptors = new Map<string, HistoryDecryptor>();
  /**
   * Recipient public keys by a digest of the seed they come from: a device
   * group's nodes share their group's seed, and the decryptor already derived
   * the key when it took the seed. Public keys only; the seeds are not kept.
   */
  private readonly publicKeys = new Map<string, Uint8Array>();
  private readonly seedsLoaded = new Map<string, Promise<void>>();
  private readonly registering = new Map<string, Promise<void>>();
  private readonly pendingUpdates = new Map<string, { unlock: Set<string> | 'all' | null; timer: ReturnType<typeof setTimeout> }>();
  private readonly unlockListeners = new Set<UnlockListener>();
  /** Backends removed while a registration ran: nothing may be saved for them. */
  private readonly removed = new Set<string>();
  /** Devices whose grants are fulfilled without asking (a device group's members), with the history key the verified roster lists for each. */
  private autoGrantDevices: (backendId: string) => ReadonlyMap<string, string> = () => new Map();
  /** A backend-group node's seed is its group's history key: a reset or a lost seed installs that again instead of a random one. */
  private groupSeed: (backendId: string) => Promise<Uint8Array | null> = async () => null;
  private localRids: Promise<Record<string, string>> | null = null;
  /** The local ciphertext cache: wraps are read from it, and it is wiped whenever this device may no longer read a backend's history. */
  private cache: (Pick<HistoryTailCache, 'wrapsFetcher' | 'forgetBackend'> & Partial<Pick<HistoryTailCache, 'wrapsBatchFetcher'>>) | null = null;
  private readonly droppedListeners = new Set<(backendId: string) => void>();

  constructor(
    private readonly links: HistoryLinks,
    private readonly storage: { secrets: SecretStore; kv: KeyValueStore } = { secrets: secretStore, kv: keyValueStore },
  ) {}

  /** Follows the links and forgets a removed backend's keys; returns a stop function. */
  attach(backends: Pick<BackendStore, 'onRemoved'>): () => void {
    void this.storage.kv.getJson(DISMISSED_NOTICES_KEY).then((value) => {
      if (Array.isArray(value)) this.dismissedNotices.set(value.filter((id): id is string => typeof id === 'string'));
    });
    const stopListening = this.links.listen({
      // Register on every (re)connect: a write needs this device among the recipients.
      onOpen: (link) => { void this.refresh(link.id, true); },
      onMessage: (link, message) => {
        if (message.type === HISTORY_ENCRYPTION_UPDATED) this.receiveUpdate(link.id, message.payload);
      },
      onCommandError: (link, code) => {
        // No recipient to encrypt the write for: register this device again.
        if (code === HISTORY_KEY_REQUIRED) void this.refresh(link.id, true);
        if (code === HISTORY_ACCESS_REVOKED) {
          this.patch(link.id, { accessRevoked: true });
          this.dropLocalHistory(link.id);
        }
      },
    });
    const stopRemoved = backends.onRemoved((id) => this.forget(id));
    return () => {
      stopListening();
      stopRemoved();
    };
  }

  view(backendId: string): HistoryView {
    return this.views.get()[backendId] ?? IDLE_VIEW;
  }

  onUnlocked(listener: UnlockListener): () => void {
    this.unlockListeners.add(listener);
    return () => { this.unlockListeners.delete(listener); };
  }

  /** The backend's decryptor, with this device's seed loaded. */
  async decryptor(backendId: string): Promise<HistoryDecryptor> {
    const decryptor = this.decryptorFor(backendId);
    let loaded = this.seedsLoaded.get(backendId);
    if (!loaded) {
      loaded = this.loadSeed(backendId).then((seed) => {
        if (!seed) return;
        if (!decryptor.recipientIds.length) {
          perfTime('history decryptor seed', () => decryptor.setSeeds([seed]));
          // Derived just now: registering and the state read take it from here.
          const publicKey = decryptor.recipientPublicKey;
          if (publicKey) this.publicKeys.set(seedDigest(seed), publicKey);
        }
        seed.fill(0);
      }, (error: unknown) => {
        // Unreadable now (keychain locked, damaged seed): decrypt nothing this
        // time and read the seed again on the next call.
        this.seedsLoaded.delete(backendId);
        this.patch(backendId, keyErrorOf(error));
      });
      this.seedsLoaded.set(backendId, loaded);
    }
    await loaded;
    return decryptor;
  }

  /** Reads the state; with `register`, creates and registers this device's key (one run at a time per backend). */
  refresh(backendId: string, register = false): Promise<void> {
    if (!register) return this.readState(backendId, false);
    const running = this.registering.get(backendId);
    if (running) return running;
    const run = this.readState(backendId, true).finally(() => { this.registering.delete(backendId); });
    this.registering.set(backendId, run);
    return run;
  }

  /** A fresh recovery key, shown to the user before anything is uploaded. */
  createRecoveryDraft(): RecoveryKeyDraft {
    const { secretKey } = generateHistoryRecipientKeyPair();
    return { seed: secretKey, words: recoveryWordsFromSeed(secretKey), qrPayload: recoveryQrPayload(secretKey) };
  }

  /** Uploads only the recovery public key; the seed is zeroed here. */
  async confirmRecoveryKey(backendId: string, draft: RecoveryKeyDraft): Promise<void> {
    const pair = historyRecipientKeyPairFromSeed(draft.seed);
    try {
      await this.send(backendId, historyCommands.setRecovery(pair.publicKey));
    } finally {
      draft.seed.fill(0);
      pair.secretKey.fill(0);
    }
    await this.refresh(backendId);
  }

  async requestGrant(backendId: string): Promise<void> {
    await this.send(backendId, historyCommands.requestGrant());
    await this.refresh(backendId);
  }

  /**
   * Shares this device's history with a device that asked for it: re-wraps
   * every key this device holds for the grant's public key, resuming from
   * where an interrupted run stopped (the desktop's `authorizeGrant`). The
   * seed is zeroed once the run ends.
   */
  async authorizeGrant(backendId: string, grant: HistoryGrant): Promise<void> {
    const key = grantRunKey(backendId, grant.grantId);
    if (this.grantControllers.has(key)) return;
    if (!grant.publicKey) throw new Error(t('history.grantRecipientMissing'));
    const targetPublicKey = decodeBase64Url(grant.publicKey);
    const controller = new AbortController();
    this.grantControllers.set(key, controller);
    // An interrupted run resumes from its cursor; a finished one starts over.
    const previous = this.grantRuns.get()[key]?.progress;
    const start: HistoryRewrapProgress = previous?.cursor ? previous : { processed: 0, added: 0, skipped: 0 };
    const update = (run: GrantRun) => this.grantRuns.set((runs) => ({ ...runs, [key]: run }));
    update({ running: true, progress: start });
    let last = start;
    let seed: Uint8Array | null = null;
    try {
      seed = await this.loadSeed(backendId);
      if (!seed) throw new Error(t('history.deviceKeyMissing'));
      const result = await rewrapHistoryKeys({
        send: (frame) => this.send(backendId, frame), sourceSeed: seed, targetPublicKey, expectedTargetRid: grant.rid, grantId: grant.grantId,
        cursor: start.cursor, signal: controller.signal,
        onProgress: (progress) => {
          last = { processed: start.processed + progress.processed, added: start.added + progress.added, skipped: start.skipped + progress.skipped, ...(progress.cursor ? { cursor: progress.cursor } : {}) };
          update({ running: true, progress: last });
        },
      });
      last = { processed: start.processed + result.processed, added: start.added + result.added, skipped: start.skipped + result.skipped };
      update({ running: false, progress: last });
      await this.refresh(backendId);
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      update({ running: false, progress: last, error: aborted ? t('history.grantPaused') : error instanceof Error ? error.message : t('history.grantFailed') });
      if (!aborted) throw error;
    } finally {
      seed?.fill(0);
      this.grantControllers.delete(key);
    }
  }

  /**
   * While this device waits for a grant, re-reads the state every
   * `GRANT_WATCH_MS`: a fulfilled wait then unlocks even when the
   * `history.encryption.updated` push never reached the phone. Returns a stop function.
   */
  watchGrant(backendId: string): () => void {
    const timer = setInterval(() => {
      if (grantPending(this.view(backendId))) void this.refresh(backendId);
    }, GRANT_WATCH_MS);
    return () => clearInterval(timer);
  }

  /** Stops an authorization after its current batch; it resumes from there. */
  pauseGrant(backendId: string, grantId: string): void {
    this.grantControllers.get(grantRunKey(backendId, grantId))?.abort();
  }

  /** Declines another device's request. */
  async dismissGrant(backendId: string, grantId: string): Promise<void> {
    await this.send(backendId, historyCommands.dismissGrant(grantId));
    await this.refresh(backendId);
  }

  /** Revokes a device or recovery recipient: it can no longer read history this backend wraps from now on. */
  revokeRecipient(backendId: string, rid: string): Promise<HistoryEncryptionState> {
    return this.applyState(backendId, historyCommands.revoke(rid));
  }

  /** Lifts a revoked device's block; it registers a fresh key on its next connect. */
  restoreDevice(backendId: string, deviceId: string): Promise<HistoryEncryptionState> {
    return this.applyState(backendId, historyCommands.restoreDevice(deviceId));
  }

  /** Imports a recovery key: a self-grant from the recovery recipient to this device. The recovery seed is never stored. */
  async importRecoveryKey(backendId: string, input: string, onProgress?: (progress: HistoryRewrapProgress) => void): Promise<HistoryRewrapProgress> {
    const recoverySeed = parseRecoveryKey(input);
    try {
      const recovery = historyRecipientKeyPairFromSeed(recoverySeed);
      recovery.secretKey.fill(0);
      const rid = ridOf(recovery.publicKey);
      if (!this.view(backendId).state?.recipients.some((item) => item.kind === 'recovery' && item.rid === rid)) {
        throw new Error(t('history.recoveryUnknown'));
      }
      const seed = await this.loadSeed(backendId);
      if (!seed) throw new Error(t('history.deviceKeyMissing'));
      let publicKey: Uint8Array;
      try {
        publicKey = this.recipientPublicKey(seed);
      } finally {
        seed.fill(0);
      }
      const result = await rewrapHistoryKeys({ send: (frame) => this.send(backendId, frame), sourceSeed: recoverySeed, targetPublicKey: publicKey, onProgress });
      this.unlock(backendId);
      return result;
    } finally {
      recoverySeed.fill(0);
    }
  }

  /** Hides the "no recovery key" reminder for a backend (after the user confirmed). */
  dismissRecoveryNotice(backendId: string): void {
    const next = [...new Set([...this.dismissedNotices.get(), backendId])];
    this.dismissedNotices.set(next);
    void this.storage.kv.setJson(DISMISSED_NOTICES_KEY, next);
  }

  /**
   * Uses `cache` for wrapped keys and wipes it with the history it holds
   * (docs/history-encryption.md: revoked, re-keyed, removed backend).
   */
  setCache(cache: Pick<HistoryTailCache, 'wrapsFetcher' | 'forgetBackend'> & Partial<Pick<HistoryTailCache, 'wrapsBatchFetcher'>>): void {
    this.cache = cache;
  }

  /**
   * Calls `listener` whenever what this device holds of a backend's history
   * must go (the cached ciphertext, and text decrypted from it that is kept
   * in memory, such as the search index); returns a stop function.
   */
  onLocalHistoryDropped(listener: (backendId: string) => void): () => void {
    this.droppedListeners.add(listener);
    return () => { this.droppedListeners.delete(listener); };
  }

  /** Wipes the local copies of a backend's history (`onLocalHistoryDropped`). */
  private wipeLocal(backendId: string): void {
    void this.cache?.forgetBackend(backendId);
    for (const listener of this.droppedListeners) listener(backendId);
  }

  /**
   * This device may no longer read the backend's history (revoked): the
   * keys it opened and the cached ciphertext go, as on the desktop. The seed
   * stays; a restored device reads it again.
   */
  private dropLocalHistory(backendId: string): void {
    this.decryptors.get(backendId)?.clear();
    this.decryptors.delete(backendId);
    this.seedsLoaded.delete(backendId);
    this.wipeLocal(backendId);
  }

  /** Forgets everything held for a removed backend. */
  async forget(backendId: string): Promise<void> {
    this.removed.add(backendId);
    this.wipeLocal(backendId);
    this.decryptors.get(backendId)?.clear();
    this.decryptors.delete(backendId);
    this.seedsLoaded.delete(backendId);
    this.views.set(({ [backendId]: _removed, ...rest }) => rest);
    await this.storage.secrets.remove(seedKey(backendId));
    await this.rememberRid(backendId, undefined);
  }

  /** Runs a settings action that answers with the encryption state (the desktop's `applyState`). */
  private async applyState(backendId: string, frame: HistoryCommandFrame): Promise<HistoryEncryptionState> {
    const state = parseHistoryEncryptionState(await this.send(backendId, frame));
    if (this.removed.has(backendId)) return state;
    this.patch(backendId, { status: 'ready', state, ...(state.myAccess ? { accessRevoked: state.myAccess === 'revoked' } : {}) });
    if (state.myAccess === 'revoked') this.dropLocalHistory(backendId);
    return state;
  }

  private async readState(backendId: string, register: boolean): Promise<void> {
    const link = this.links.link(backendId);
    // Nothing to ask before the socket is up.
    if (!link || link.status.get().phase !== 'open') return;
    if (link.status.get().version?.historyEncryption !== 1) {
      this.views.set((views) => ({ ...views, [backendId]: { status: 'unavailable', accessRevoked: false } }));
      return;
    }
    this.patch(backendId, { status: 'loading' });
    let state: HistoryEncryptionState;
    try {
      state = parseHistoryEncryptionState(await this.send(backendId, historyCommands.get()));
    } catch (error) {
      this.views.set((views) => ({ ...views, [backendId]: { status: 'unavailable', accessRevoked: false, error: error instanceof Error ? error.message : t('history.stateFailed') } }));
      return;
    }
    const before = this.view(backendId);
    let localRid: string | undefined;
    let keyFailure: { keyError: string; keyErrorKind: HistoryKeyErrorKind } | undefined;
    // A revoked device never registers (nor re-keys) until it is restored.
    let revoked = state.myAccess === 'revoked';
    try {
      let seed = await this.loadSeed(backendId);
      if (!seed && register && !revoked) {
        const groupSeed = await this.groupSeed(backendId);
        if (groupSeed) {
          // A group node's key is the group's: installing it again loses nothing.
          seed = groupSeed;
        } else {
          // A key this device registered before is gone: a silent new one
          // would replace it on the backend (and with device auth revoke it).
          // The user decides (`resetDeviceKey`).
          const previous = (await this.knownRids())[backendId];
          if (previous && state.recipients.some((item) => item.rid === previous && !item.revokedAt)) {
            throw new HistoryKeyError('missing', t('history.keyLost'));
          }
          seed = generateHistoryRecipientKeyPair().secretKey;
        }
        await this.saveSeed(backendId, seed);
      }
      if (seed) {
        // The decryptor first: taking the seed, it derives the public key once for both.
        const decryptor = await this.decryptor(backendId);
        const publicKey = this.recipientPublicKey(seed);
        localRid = ridOf(publicKey);
        if (decryptor.recipientIds[0] !== localRid) decryptor.setSeeds([seed]);
        decryptor.forgetMissing();
        seed.fill(0);
        if (register && !revoked && state.myRid !== localRid) {
          try {
            await this.send(backendId, historyCommands.register(publicKey));
          } catch (error) {
            // A revoked key can never be registered again (CONFLICT): continue
            // with a fresh key, which needs a new grant for older history.
            if (!(error instanceof ProtocolCommandError && error.code === 'CONFLICT')) throw error;
            const fresh = generateHistoryRecipientKeyPair();
            // Re-keyed: nothing cached under the old key is readable any more.
            this.wipeLocal(backendId);
            await this.saveSeed(backendId, fresh.secretKey);
            decryptor.setSeeds([fresh.secretKey]);
            fresh.secretKey.fill(0);
            localRid = ridOf(fresh.publicKey);
            await this.send(backendId, historyCommands.register(fresh.publicKey));
          }
          state = parseHistoryEncryptionState(await this.send(backendId, historyCommands.get()));
        }
      }
    } catch (error) {
      if (error instanceof ProtocolCommandError && error.code === HISTORY_ACCESS_REVOKED) revoked = true;
      else keyFailure = keyErrorOf(error);
    }
    if (this.removed.has(backendId)) return;
    const keyError = keyFailure?.keyError;
    this.views.set((views) => ({ ...views, [backendId]: { status: 'ready', state, localRid, ...keyFailure, accessRevoked: revoked } }));
    if (localRid && !revoked && state.recipients.some((item) => item.rid === localRid && !item.revokedAt)) await this.rememberRid(backendId, localRid);
    if (revoked) this.dropLocalHistory(backendId);
    // Another key than before (a fresh seed): what was cached under the old one goes.
    else if (before.localRid && localRid && before.localRid !== localRid) this.wipeLocal(backendId);
    if (!revoked && !keyError && localRid) this.autoAuthorize(backendId, state, localRid);
    // A grant this device waited for was fulfilled while no update reached it
    // (the phone was in the background): the wraps are there now.
    const waited = grantPending(before);
    const fulfilled = localRid && state.grants.some((grant) => grant.rid === localRid && grant.status === 'fulfilled');
    if (waited && fulfilled) this.unlock(backendId);
  }

  /**
   * Who joined a device group was approved there, history included
   * (docs/mesh-v1.md "History"): `devices(backendId)` names the backend's
   * group members, whose pending grants are then fulfilled without asking,
   * as on the desktop.
   */
  setAutoGrantDevices(devices: (backendId: string) => ReadonlyMap<string, string>): void {
    this.autoGrantDevices = devices;
  }

  /** Where a backend-group node's seed comes from (its group's history key); `null` for other backends. */
  setGroupSeedSource(source: (backendId: string) => Promise<Uint8Array | null>): void {
    this.groupSeed = source;
  }

  /**
   * Fulfills `deviceId`'s pending grant with this device's key (adding a
   * paired backend to a group). `historyKey` is the device's key in the
   * verified roster: a grant for another key is refused (the desktop's
   * `authorizeDevice`).
   */
  async authorizeDevice(backendId: string, deviceId: string, historyKey: string): Promise<void> {
    const state = parseHistoryEncryptionState(await this.send(backendId, historyCommands.get()));
    const grant = state.grants.find((item) => item.deviceId === deviceId && item.status === 'pending' && item.publicKey);
    if (!grant) return;
    if (trustedGrantRid(grant, new Map([[deviceId, historyKey]])) !== grant.rid) throw new Error(t('history.grantKeyMismatch'));
    await this.authorizeGrant(backendId, grant);
  }

  /**
   * Replaces this device's history key when its seed is lost or damaged (the
   * desktop's `resetDeviceKey`). A backend-group node gets its group's key
   * back instead of a random one. History wrapped only for the old key needs
   * a new grant from another device or the recovery key. Without device
   * auth every client's key stays registered side by side, so the old one is
   * revoked once the new one is in (with device auth registering revokes it).
   */
  async resetDeviceKey(backendId: string): Promise<void> {
    if (this.view(backendId).accessRevoked) throw new Error(t('history.accessRevoked'));
    const link = this.links.link(backendId);
    if (!link || link.status.get().phase !== 'open') throw new Error(t('history.notConnected'));
    for (let running = this.registering.get(backendId); running; running = this.registering.get(backendId)) {
      await running.catch(() => undefined);
    }
    const prefix = `${backendId}:`;
    for (const [key, controller] of this.grantControllers) if (key.startsWith(prefix)) controller.abort();
    this.grantRuns.set((runs) => Object.fromEntries(Object.entries(runs).filter(([key]) => !key.startsWith(prefix))));
    const previousRid = this.view(backendId).localRid ?? (await this.knownRids())[backendId];
    const groupSeed = await this.groupSeed(backendId);
    this.decryptors.get(backendId)?.clear();
    this.decryptors.delete(backendId);
    this.seedsLoaded.delete(backendId);
    if (groupSeed) {
      try {
        await this.installSeed(backendId, groupSeed);
      } finally {
        groupSeed.fill(0);
      }
    } else {
      await this.storage.secrets.remove(seedKey(backendId));
      this.wipeLocal(backendId);
      // Lets `readState` generate a fresh key although one was registered before.
      await this.rememberRid(backendId, undefined);
    }
    await this.refresh(backendId, true);
    const view = this.view(backendId);
    if (view.keyError) throw new Error(view.keyError);
    if (!view.localRid) throw new Error(t('history.keyFailed'));
    const old = previousRid && previousRid !== view.localRid
      ? view.state?.recipients.find((item) => item.rid === previousRid && item.kind === 'device' && !item.revokedAt)
      : undefined;
    // Only without device auth (every connection is `local`): a revoke there blocks no device.
    if (old && old.deviceId === 'local') await this.revokeRecipient(backendId, old.rid);
  }

  /** Stores `seed` as `backendId`'s history key before its first connect registers it (a group node's profile). */
  async installSeed(backendId: string, seed: Uint8Array): Promise<void> {
    this.removed.delete(backendId);
    this.wipeLocal(backendId);
    await this.saveSeed(backendId, seed);
    this.decryptors.get(backendId)?.setSeeds([seed]);
  }

  private autoAuthorize(backendId: string, state: HistoryEncryptionState, localRid: string): void {
    const devices = this.autoGrantDevices(backendId);
    if (!devices.size) return;
    for (const grant of state.grants) {
      if (grant.status !== 'pending' || !grant.publicKey || grant.rid === localRid) continue;
      // The key the roster lists for the device, never just the device id
      // the backend reports (`authorizeGrant` also checks the key hashes to it).
      if (trustedGrantRid(grant, devices) !== grant.rid) continue;
      const key = grantRunKey(backendId, grant.grantId);
      // A failed run waits for the user (or the next pushed update) instead of looping.
      if (this.grantControllers.has(key) || this.grantRuns.get()[key]?.error) continue;
      void this.authorizeGrant(backendId, grant).catch(() => undefined);
    }
  }

  private receiveUpdate(backendId: string, payload: unknown): void {
    const update = parseHistoryEncryptionUpdate(payload);
    if (!update) return;
    const reaction = historyUpdateReaction(update, [this.view(backendId).localRid]);
    const pending = this.pendingUpdates.get(backendId);
    const folded = pending?.unlock ?? null;
    const unlock: Set<string> | 'all' | null = reaction.unlock === 'all' || folded === 'all'
      ? 'all'
      : reaction.unlock ? new Set([...(folded ?? []), ...reaction.unlock]) : folded;
    if (pending) clearTimeout(pending.timer);
    const timer = setTimeout(() => {
      const due = this.pendingUpdates.get(backendId);
      this.pendingUpdates.delete(backendId);
      if (due?.unlock) this.unlock(backendId, due.unlock === 'all' ? undefined : [...due.unlock]);
      void this.refresh(backendId, true);
    }, UPDATE_FOLD_MS);
    this.pendingUpdates.set(backendId, { unlock, timer });
  }

  /** New wraps arrived: locked rows may open now. */
  private unlock(backendId: string, conversationIds?: readonly string[]): void {
    this.decryptors.get(backendId)?.forgetMissing();
    this.unlockListeners.forEach((listener) => listener(backendId, conversationIds));
  }

  private decryptorFor(backendId: string): HistoryDecryptor {
    let decryptor = this.decryptors.get(backendId);
    if (!decryptor) {
      const rawSingle = historyWrapsFetcher((frame) => this.send(backendId, frame));
      const rawBatch = historyWrapsBatchFetcher((frame) => this.send(backendId, frame));
      const fetchWraps = this.cache ? this.cache.wrapsFetcher(backendId, rawSingle) : rawSingle;
      const fallbackBatch: HistoryWrapsBatchFetcher = async ({ items, rid }) => {
        const out: Record<string, Record<string, import('@todex/protocol/historyCrypto').HistoryWrappedKeyJson>> = {};
        for (const item of items) {
          out[item.conversationId] = await rawSingle({ conversationId: item.conversationId, kids: item.kids, rid });
        }
        return out;
      };
      const dynamicBatch: HistoryWrapsBatchFetcher = (request) => {
        const supported = this.links.link(backendId)?.status.get().version?.historyWrapsBatch === 1;
        return supported ? rawBatch(request) : fallbackBatch(request);
      };
      decryptor = new HistoryDecryptor({
        // Wraps already cached answer without a round trip (and offline).
        fetchWraps,
        fetchWrapsBatch: this.cache?.wrapsBatchFetcher ? this.cache.wrapsBatchFetcher(backendId, dynamicBatch) : dynamicBatch,
        // Hermes has no DecompressionStream; sealed frames are raw DEFLATE.
        inflateFrame: (bytes) => inflateSync(bytes),
      });
      this.decryptors.set(backendId, decryptor);
    }
    return decryptor;
  }

  private send(backendId: string, frame: HistoryCommandFrame): Promise<Record<string, unknown>> {
    const link = this.links.link(backendId);
    if (!link) return Promise.reject(new Error(t('history.notConnected')));
    return link.request(frame.type, frame.payload);
  }

  /**
   * The public key of a seed, derived once per seed: the derivation is a full
   * ML-KEM-768 + X25519 key generation in plain JavaScript, and every link
   * open asks again for the same seed. Keyed by the seed's digest, so a new
   * seed (re-keyed, restored) derives afresh; the seed itself is not kept.
   */
  private recipientPublicKey(seed: Uint8Array): Uint8Array {
    const digest = seedDigest(seed);
    const known = this.publicKeys.get(digest);
    if (known) return known;
    const pair = perfTime('history key derive', () => historyRecipientKeyPairFromSeed(seed));
    pair.secretKey.fill(0);
    this.publicKeys.set(digest, pair.publicKey);
    return pair.publicKey;
  }

  private async loadSeed(backendId: string): Promise<Uint8Array | null> {
    let saved: string | null;
    try {
      saved = await this.storage.secrets.get(seedKey(backendId));
    } catch {
      throw new HistoryKeyError('storage', t('history.keyUnreadable'));
    }
    if (!saved) return null;
    let seed: Uint8Array;
    try {
      seed = decodeBase64Url(saved);
    } catch {
      throw new HistoryKeyError('corrupt', t('history.keyCorrupt'));
    }
    if (seed.length !== 32) {
      seed.fill(0);
      throw new HistoryKeyError('corrupt', t('history.keyCorrupt'));
    }
    return seed;
  }

  private knownRids(): Promise<Record<string, string>> {
    this.localRids ??= this.storage.kv.getJson(LOCAL_RIDS_KEY).then((value) => (
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
        : {}
    ), () => ({}));
    return this.localRids;
  }

  private async rememberRid(backendId: string, rid: string | undefined): Promise<void> {
    const known = await this.knownRids();
    if (known[backendId] === rid) return;
    const { [backendId]: _previous, ...rest } = known;
    const next = rid ? { ...rest, [backendId]: rid } : rest;
    this.localRids = Promise.resolve(next);
    await this.storage.kv.setJson(LOCAL_RIDS_KEY, next).catch(() => undefined);
  }

  private async saveSeed(backendId: string, seed: Uint8Array): Promise<void> {
    if (this.removed.has(backendId)) throw new Error(t('history.keyFailed'));
    await this.storage.secrets.set(seedKey(backendId), encodeBase64Url(seed));
    this.seedsLoaded.set(backendId, Promise.resolve());
  }

  private patch(backendId: string, patch: Partial<HistoryView>): void {
    this.views.set((views) => ({ ...views, [backendId]: { ...(views[backendId] ?? IDLE_VIEW), ...patch } }));
  }
}

/**
 * The recipient id a grant must carry to be fulfilled without asking: the rid
 * of the history key the verified roster lists for that device (the
 * desktop's `trustedGrantRid`), never the key the backend reports.
 */
export function trustedGrantRid(grant: HistoryGrant, rosterKeys: ReadonlyMap<string, string>): string | null {
  const rosterKey = rosterKeys.get(grant.deviceId);
  if (!rosterKey) return null;
  try {
    return ridOf(decodeBase64Url(rosterKey));
  } catch {
    return null;
  }
}

/** Names a seed without keeping it (`HistoryKeys.publicKeys`). */
function seedDigest(seed: Uint8Array): string {
  return encodeBase64Url(sha256(seed));
}
