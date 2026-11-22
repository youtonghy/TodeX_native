import { deviceIdentityFromSecret, generateDeviceIdentity } from '@todex/protocol/deviceAuth';
import {
  DevicePairingRetryableError,
  PAIRING_POLL_INTERVAL_MS,
  beginDevicePairing,
  fetchBackendDeployment,
  nextPairingPollDelayMs,
  type DevicePairingErrorCode,
  type DevicePairingRequest,
} from '@todex/protocol/devicePairing';
import type { BackendDeployment } from '@todex/protocol/pathMapping';
import { t, type MessageKey } from '../i18n';
import type { BackendProfile, PairingCredentials } from './backends';
import { nativeFetch } from '../platform/fetch';
import { createStore, type Store } from './store';

export type PairingPhase = 'idle' | 'requesting' | 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled' | 'error';

export type PairingState = {
  phase: PairingPhase;
  verificationCode: string;
  transportFingerprint: string;
  remainingSeconds: number;
  /** The request's lifetime when it was shown, for a countdown's full scale. */
  totalSeconds: number;
  /** Where the backend runs, for the approval instructions. */
  deployment: BackendDeployment;
  error: string;
};

const PAIRING_MESSAGES: Record<DevicePairingErrorCode, MessageKey> = {
  checksum: 'pair.errChecksum',
  conflict: 'pair.errConflict',
  encryptionRequired: 'pair.errEncryptionRequired',
  http: 'pair.errHttp',
  invalidRequest: 'pair.errInvalidRequest',
  invalidResponse: 'pair.errInvalidResponse',
  invalidStatus: 'pair.errInvalidStatus',
  invalidTransport: 'pair.errInvalidTransport',
  invalidUrl: 'pair.errInvalidUrl',
  network: 'pair.errNetwork',
  noResult: 'pair.errNoResult',
  polling: 'pair.errPolling',
  rejectedRequest: 'pair.errRejectedRequest',
  timeout: 'pair.errTimeout',
  tooLarge: 'pair.errTooLarge',
  tooMany: 'pair.errTooMany',
  transportMismatch: 'pair.errTransportMismatch',
  unsupported: 'pair.errUnsupported',
};

export function pairingMessage(code: DevicePairingErrorCode, params: { status?: number }): string {
  return t(PAIRING_MESSAGES[code], params.status === undefined ? undefined : { status: params.status });
}

export type PairingFlowDeps = {
  begin: typeof beginDevicePairing;
  fetchDeployment: typeof fetchBackendDeployment;
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

const defaultDeps: PairingFlowDeps = {
  begin: (serverUrl, deviceName, device, signal, options) => beginDevicePairing(serverUrl, deviceName, device, signal, { fetchImpl: nativeFetch, ...options }),
  fetchDeployment: fetchBackendDeployment,
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

const initialState: PairingState = {
  phase: 'idle',
  verificationCode: '',
  transportFingerprint: '',
  remainingSeconds: 0,
  totalSeconds: 0,
  deployment: 'host',
  error: '',
};

/**
 * One device-pairing attempt for a backend (the desktop's
 * `DevicePairingPanel` flow). Re-pairing reuses the profile's device key, so
 * the device id and history recipient stay the same; a new key is held in
 * memory and handed to `onApproved` only once the backend approves it.
 * Polls never overlap; transient failures back off until expiry; every way
 * out but approval withdraws the request.
 */
export class PairingFlow {
  readonly state: Store<PairingState> = createStore(initialState);
  private attempt = 0;
  private request: DevicePairingRequest | null = null;
  private controller: AbortController | null = null;
  private timers: unknown[] = [];
  /** The approval is being saved: cancelling now would show a pairing that did happen as cancelled. */
  private approving = false;

  constructor(
    private readonly profile: Pick<BackendProfile, 'serverUrl' | 'deviceSecret'>,
    private readonly deviceName: string,
    private readonly onApproved: (credentials: PairingCredentials) => Promise<void>,
    private readonly deps: PairingFlowDeps = defaultDeps,
  ) {}

  async start(): Promise<void> {
    this.stop(true);
    const attempt = ++this.attempt;
    const current = () => attempt === this.attempt;
    const controller = new AbortController();
    this.controller = controller;
    const existing = deviceIdentityFromSecret(this.profile.deviceSecret);
    const device = existing ?? generateDeviceIdentity();
    this.state.set({ ...initialState, phase: 'requesting' });
    void this.deps.fetchDeployment(this.profile.serverUrl, controller.signal).then((deployment) => {
      if (current()) this.patch({ deployment });
    });
    let request: DevicePairingRequest;
    try {
      request = await this.deps.begin(this.profile.serverUrl, this.deviceName, device, controller.signal, { message: pairingMessage });
    } catch (cause) {
      if (current()) this.fail(cause, 'pair.requestFailed');
      return;
    }
    if (!current()) {
      void request.cancel().catch(() => undefined);
      return;
    }
    this.request = request;
    if (request.expiresAt <= this.deps.now()) {
      this.finish('expired', true);
      return;
    }
    this.patch({
      phase: 'pending',
      verificationCode: request.verificationCode,
      transportFingerprint: request.transportFingerprint,
      remainingSeconds: this.remaining(request),
      totalSeconds: this.remaining(request),
    });
    const tick = () => {
      if (!current()) return;
      const remainingSeconds = this.remaining(request);
      this.patch({ remainingSeconds });
      if (remainingSeconds <= 0) this.finish('expired', true);
      else this.schedule(tick, 1000);
    };
    this.schedule(tick, 1000);
    // The server's interval (older backends send none).
    const pollInterval = request.pollIntervalMs > 0 ? request.pollIntervalMs : PAIRING_POLL_INTERVAL_MS;
    let pollDelay = pollInterval;
    const poll = async () => {
      if (!current()) return;
      try {
        const result = await request.poll(controller.signal);
        if (!current()) return;
        if (request.expiresAt <= this.deps.now()) { this.finish('expired', true); return; }
        if (result.status === 'pending') {
          // Scheduled only after the previous poll settled; never overlapping.
          pollDelay = pollInterval;
          this.schedule(() => { void poll(); }, pollDelay);
          return;
        }
        if (result.status === 'approved') {
          this.request = null;
          this.approving = true;
          await this.onApproved({
            deviceSecret: device.secretKey,
            encryptionProtocol: result.pin.encryptionProtocol,
            encryptionPublicKey: result.pin.encryptionPublicKey,
            transportVerified: true,
          });
          this.approving = false;
          if (current()) this.finish('approved', false);
          return;
        }
        this.finish(result.status, false);
      } catch (cause) {
        this.approving = false;
        if (!current()) return;
        if (cause instanceof DevicePairingRetryableError && request.expiresAt > this.deps.now()) {
          pollDelay = nextPairingPollDelayMs(pollDelay, cause);
          this.schedule(() => { void poll(); }, pollDelay);
          return;
        }
        this.fail(cause, 'pair.verifyFailed');
      }
    };
    this.schedule(() => { void poll(); }, pollDelay);
  }

  /** The user cancelled: withdraw the request. */
  cancel(): void {
    if (this.approving) return;
    if (this.state.get().phase !== 'requesting' && this.state.get().phase !== 'pending') return;
    this.stop(true);
    this.patch({ phase: 'cancelled' });
  }

  /** The screen went away: stop and withdraw anything still open. */
  dispose(): void {
    this.stop(true);
  }

  private remaining(request: DevicePairingRequest): number {
    return Math.max(0, Math.ceil((request.expiresAt - this.deps.now()) / 1000));
  }

  private finish(phase: PairingPhase, withdraw: boolean): void {
    this.stop(withdraw);
    this.patch({ phase, remainingSeconds: phase === 'pending' ? this.state.get().remainingSeconds : 0 });
  }

  private fail(cause: unknown, fallback: MessageKey): void {
    this.stop(true);
    this.patch({ phase: 'error', error: cause instanceof Error && cause.message ? cause.message : t(fallback) });
  }

  private stop(withdraw: boolean): void {
    this.attempt += 1;
    this.timers.forEach((timer) => this.deps.clearTimeout(timer));
    this.timers = [];
    this.controller?.abort();
    this.controller = null;
    const request = this.request;
    this.request = null;
    if (withdraw && request) void request.cancel().catch(() => undefined);
  }

  private schedule(callback: () => void, ms: number): void {
    this.timers.push(this.deps.setTimeout(callback, ms));
  }

  private patch(patch: Partial<PairingState>): void {
    this.state.set((state) => ({ ...state, ...patch }));
  }
}
