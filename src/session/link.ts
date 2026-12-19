import { inspectServerUrl, nextReconnectDelayMs, probeBackendConnection, type ServerVersionInfo } from '@todex/protocol/connectionProbe';
import { ConnectionError, type ConnectionFailureCode } from '@todex/protocol/connectionError';
import { Gunzip } from 'fflate';
import { TransportCryptoError } from '@todex/protocol/secureChannel';
import {
  createSecureTransport,
  deviceRequestSigner,
  verifyTransportPolicy,
  type SecureRequest,
  type SecureResponse,
  type SecureSocket,
  type SecureStreamResponse,
  type SecureTransport,
  type SecureTransportProfile,
} from '@todex/protocol/secureTransport';
import { startSocketVerification } from '@todex/protocol/socketVerification';
import { createRequestId } from '@todex/protocol/todex';
import { HISTORY_ENCRYPTION_CAPABILITY, V2ApiClient, type ProviderDescriptor, type V2Message } from '@todex/protocol/v2';
import { t } from '../i18n';
import type { BackendProfile } from './backends';
import { ProtocolCommands } from './commands';
import { createStore, type Store } from './store';
import { describeConnectionError, describeTransportFailure, type TransportFailure } from './transportFailure';
import { cachedDeviceIdentity } from './deviceIdentity';
import { PERF_PROBE, perfMark, perfTime } from '../dev/jsBlockProbe';

export type LinkPhase = 'idle' | 'connecting' | 'open' | 'closed' | 'error';

export type LinkStatus = {
  phase: LinkPhase;
  /** Why the last attempt failed ('' when it did not). */
  error: string;
  code: ConnectionFailureCode | '';
  /** Only pairing again can fix the failure. */
  needsRepair: boolean;
  version: ServerVersionInfo | null;
  providers: ProviderDescriptor[];
  /** Bumped on every verified open; resubscribe-on-reconnect keys on it. */
  epoch: number;
  /** When the next automatic attempt runs (0 when none is scheduled). */
  retryAt: number;
};

export const INITIAL_LINK_STATUS: LinkStatus = {
  phase: 'idle', error: '', code: '', needsRepair: false, version: null, providers: [], epoch: 0, retryAt: 0,
};

/** Close code the backend uses for a revoked device (API.md, device auth). */
const DEVICE_REVOKED_CLOSE = 4401;
/** A starting backend answers its first request only once loaded. */
const BACKEND_READY_TIMEOUT_MS = 120_000;
const SOCKET_VERIFICATION_TIMEOUT_MS = 10_000;
/** A half-open socket (network switch, NAT timeout) never reports closing:
 * ping it like the desktop does and drop it after two missed pongs. */
const HEARTBEAT_INTERVAL_MS = 30_000;
const HEARTBEAT_TIMEOUT_MS = 10_000;
/**
 * A socket that heard nothing for this long is gone: the backend drops a
 * client that answers no ping for 90 s (`WS_CLIENT_TIMEOUT` in TodeX_backend
 * `src/server/ws/socket.rs`). Typically the app was frozen in the background.
 */
export const LINK_SILENCE_LIMIT_MS = 90_000;
const HEARTBEAT_MISSES = 2;

export type LinkDeps = {
  fetchImpl?: typeof fetch;
  WebSocketImpl?: typeof WebSocket;
  verifyPolicy: typeof verifyTransportPolicy;
  createTransport: typeof createSecureTransport;
  probe: typeof probeBackendConnection;
  startVerification: typeof startSocketVerification;
  random: () => number;
  now: () => number;
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  /** Runs a request's sealing in a turn of its own (`SealPacer`, shared by the links); at once without it. */
  pace?: <T>(seal: () => Promise<T>) => Promise<T>;
};

/** A device identity this slow was derived just now (the first in a process), not read from the cache. */
const SLOW_IDENTITY_MS = 20;

/** Inflates gzip bytes while enforcing a hard decompressed byte ceiling. */
function cappedGunzip(bytes: Uint8Array, maxBytes: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  let overflow = false;
  const inflator = new Gunzip((chunk) => {
    total += chunk.length;
    if (total > maxBytes) {
      overflow = true;
      return;
    }
    chunks.push(chunk);
  });
  inflator.push(bytes, true);
  if (overflow) throw ConnectionError.responseTooLarge(maxBytes);
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export const defaultLinkDeps: Omit<LinkDeps, 'fetchImpl'> = {
  verifyPolicy: verifyTransportPolicy,
  createTransport: createSecureTransport,
  probe: probeBackendConnection,
  startVerification: startSocketVerification,
  random: Math.random,
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** What the rest of the session uses of a backend's connection. */
export interface LinkHandle {
  readonly id: string;
  readonly status: Store<LinkStatus>;
  /**
   * Sends a v2 command; rejects with `ProtocolCommandError`. `id` names the
   * command (a fresh one by default): a prompt's id is its `clientRequestId`,
   * which finds its turn in the journal after a lost acknowledgement.
   */
  request: (type: string, payload: Record<string, unknown>, timeoutMs?: number, id?: string) => Promise<Record<string, unknown>>;
  /**
   * REST through this backend's sealed transport (only after a connect built
   * it). `timeout` overrides the client's 30 s default per request.
   */
  api: (options?: { timeout?: number }) => V2ApiClient | null;
  /** One raw request through the sealed transport, for routes the API client lacks. */
  fetch: (request: SecureRequest) => Promise<SecureResponse>;
  /**
   * One raw request whose body is read as it arrives (the Browser tab's
   * forwarded pages). Optional so test doubles need not implement it.
   */
  fetchStream?: (request: SecureRequest) => Promise<SecureStreamResponse>;
}

export type LinkEvents = {
  /** The socket opened and proved the pinned key; commands flow from here. */
  onOpen?: (link: LinkHandle) => void;
  /** Anything that is not the answer to a command (events, pushed updates).
   * `raw` is the whole frame: `conversation.event` carries `delivery` and
   * `frames` next to its payload. */
  onMessage?: (link: LinkHandle, message: V2Message, raw: Record<string, unknown>) => void;
  /** A `server.error` answering a command, before the caller sees it. */
  onCommandError?: (link: LinkHandle, code: string) => void;
  onClose?: (link: LinkHandle) => void;
};

/**
 * One backend's connection: policy check, probe, sealed `/v2/ws` socket
 * proved by a first ping (the desktop's connect sequence), then commands
 * and events. Drops reconnect with jittered back-off; failures only
 * pairing can fix (wrong key, revoked device) stop there.
 */
export class BackendLink implements LinkHandle {
  readonly status: Store<LinkStatus> = createStore(INITIAL_LINK_STATUS);
  readonly commands = new ProtocolCommands((message) => this.sendFrame(JSON.stringify(message)));
  private transport: SecureTransport | null = null;
  private socket: SecureSocket | null = null;
  private attempt: AbortController | null = null;
  private reconnectTimer: unknown = null;
  private reconnectAttempt = 0;
  private wanted = false;
  private heartbeatTimer: unknown = null;
  private heartbeatMisses = 0;
  /** When the open socket last delivered a frame (`deps.now()`). */
  private lastHeardAt = 0;
  /** When the current attempt started (`performance.now()`), for the probe's `[perf] link` lines. */
  private attemptStartedAt = 0;

  constructor(
    readonly profile: BackendProfile,
    private readonly deps: LinkDeps,
    private readonly events: LinkEvents = {},
  ) {}

  get id(): string {
    return this.profile.id;
  }

  api(options: { timeout?: number } = {}): V2ApiClient | null {
    return this.transport
      ? new V2ApiClient({ serverUrl: this.profile.serverUrl, transport: this.transport, historyEncryption: true, timeout: options.timeout })
      : null;
  }

  fetch(request: SecureRequest): Promise<SecureResponse> {
    if (!this.transport) return Promise.reject(new Error(t('history.notConnected')));
    return this.transport.fetch(request);
  }

  fetchStream(request: SecureRequest): Promise<SecureStreamResponse> {
    if (!this.transport) return Promise.reject(new Error(t('history.notConnected')));
    return this.transport.fetchStream(request);
  }

  request(type: string, payload: Record<string, unknown>, timeoutMs?: number, id?: string): Promise<Record<string, unknown>> {
    return this.commands.request({ id: id ?? createRequestId(type.replace(/\W+/g, '-')), type, payload }, timeoutMs);
  }

  /**
   * Sends a local-control command (`terminal.*`) that the backend answers on
   * its event stream rather than with `server.result` (API.md, 统一 WebSocket
   * 命令面). False when the link is not open; nothing is queued. `idPrefix`
   * names the request id (the agent browser's watches use the protocol's).
   */
  send(type: string, payload: Record<string, unknown>, idPrefix = type.replace(/\W+/g, '-')): boolean {
    return this.sendFrame(JSON.stringify({ id: createRequestId(idPrefix), type, payload }));
  }

  /** Connects, and keeps reconnecting after drops until `stop()`. */
  start(): void {
    this.wanted = true;
    const { phase } = this.status.get();
    if (phase === 'open' || phase === 'connecting') return;
    this.clearReconnect();
    void this.connect();
  }

  /** Connects now even when a retry is scheduled (the user tapped retry, the app returned). */
  retryNow(): void {
    this.reconnectAttempt = 0;
    this.clearReconnect();
    this.closeCurrent();
    this.patch({ phase: 'idle', retryAt: 0 });
    this.start();
  }

  stop(): void {
    this.wanted = false;
    this.clearReconnect();
    this.closeCurrent();
    this.patch({ phase: 'idle', retryAt: 0 });
  }

  dispose(): void {
    this.stop();
    this.commands.dispose();
  }

  /**
   * Pings an open link (the app returned to the foreground); a dead socket
   * reconnects at once. One silent past `LINK_SILENCE_LIMIT_MS` (the app was
   * frozen) reconnects without waiting for the ping to time out.
   */
  async checkAlive(timeoutMs = 5000): Promise<void> {
    if (this.status.get().phase !== 'open') return;
    if (this.deps.now() - this.lastHeardAt > LINK_SILENCE_LIMIT_MS) {
      this.retryNow();
      return;
    }
    try {
      await this.request('server.ping', {}, timeoutMs);
    } catch {
      if (this.status.get().phase === 'open') this.retryNow();
    }
  }

  private closeCurrent(): void {
    this.stopHeartbeat();
    this.attempt?.abort();
    this.attempt = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
    this.commands.disconnect();
    // The socket's own onClose ignores a superseded socket; listeners still learn it closed.
    if (socket) this.events.onClose?.(this);
  }

  private sendFrame(text: string): boolean {
    const socket = this.socket;
    if (!socket?.ready || this.status.get().phase !== 'open') return false;
    socket.send(text);
    return true;
  }

  private async connect(): Promise<void> {
    const attempt = new AbortController();
    this.attempt = attempt;
    const current = () => this.attempt === attempt && !attempt.signal.aborted;
    this.patch({ phase: 'connecting', retryAt: 0 });
    try {
      await this.connectAttempt(attempt, current);
    } catch (error) {
      // A throw anywhere in the attempt (a refused URL, a WebSocket that cannot
      // be created) must not leave the link stuck connecting.
      if (current()) this.fail(describeConnectionError(error));
    }
  }

  private async connectAttempt(attempt: AbortController, current: () => boolean): Promise<void> {
    const inspected = inspectServerUrl(this.profile.serverUrl);
    if (inspected.error) {
      this.fail({ message: t('conn.failure.invalid_server_url'), retryable: false, code: 'invalid_server_url', needsRepair: false });
      return;
    }
    this.attemptStartedAt = performance.now();
    const device = perfTime('device identity', () => cachedDeviceIdentity(this.profile.deviceSecret));
    if (!device) {
      this.fail({ message: t('link.repairNeeded'), retryable: false, code: 'authentication_failed', needsRepair: true });
      return;
    }
    // The first identity in a process builds Ed25519's base point table (about
    // 130 ms on the iOS simulator), and the policy check below runs a pinned
    // key's first handshake before its own first await: a turn between them,
    // so the two are not one block. Later identities come from the cache.
    if (performance.now() - this.attemptStartedAt >= SLOW_IDENTITY_MS) {
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      if (!current()) return;
    }
    const profile: SecureTransportProfile = {
      serverUrl: inspected.origin,
      encryptionProtocol: this.profile.encryptionProtocol,
      encryptionPublicKey: this.profile.encryptionPublicKey,
      transportVerified: this.profile.transportVerified,
    };
    let stageAt = performance.now();
    try {
      // Timed up to its first await: the pinned key's check runs there.
      await perfTime(`${this.perfName()} policy check`, () => this.deps.verifyPolicy(profile, { fetchImpl: this.deps.fetchImpl, signal: attempt.signal, timeoutMs: BACKEND_READY_TIMEOUT_MS }));
      perfMark(`${this.perfName()} policy`, stageAt);
    } catch (error) {
      if (!current()) return;
      this.fail(describeTransportFailure(error)
        ?? { message: t('transport.cannotConfirmPolicy'), retryable: true, code: 'backend_unreachable', needsRepair: false });
      return;
    }
    if (!current()) return;
    const transport = pacedTransport(probedTransport(perfTime(`${this.perfName()} transport`, () => this.deps.createTransport({
      profile,
      fetchImpl: this.deps.fetchImpl,
      WebSocketImpl: this.deps.WebSocketImpl,
      signer: deviceRequestSigner(device),
      gunzip: cappedGunzip,
    })), this.perfName()), this.deps.pace);
    this.transport = transport;
    stageAt = performance.now();
    const probe = await this.deps.probe({ serverUrl: inspected.origin, transport });
    perfMark(`${this.perfName()} probe ${probe.ok ? 'ok' : probe.code || 'failed'}`, stageAt);
    if (!current()) return;
    if (probe.version || probe.providers.length) this.patch({ version: probe.version, providers: probe.providers });
    if (!probe.ok || probe.error) {
      this.fail(describeConnectionError(probe.error ?? new Error(t('conn.unreachable'))));
      return;
    }
    this.openSocket(transport, attempt);
  }

  /** `link <name>`, plus `relay` when the address is a device group relay: how `[perf]` lines name this link. */
  private perfName(): string {
    return `link ${this.profile.name}${this.profile.mesh?.via ? ' relay' : ''}`;
  }

  private openSocket(transport: SecureTransport, attempt: AbortController): void {
    const socketAt = performance.now();
    let verified = false;
    let cryptoFailed = false;
    let verification: ReturnType<typeof startSocketVerification> | null = null;
    const isCurrent = () => this.socket === socket && this.attempt === attempt;
    const markVerified = () => {
      if (!isCurrent() || !socket.ready) return;
      verified = true;
      perfMark(`${this.perfName()} socket`, socketAt);
      perfMark(`${this.perfName()} open`, this.attemptStartedAt);
      this.lastHeardAt = this.deps.now();
      this.reconnectAttempt = 0;
      this.patch({ phase: 'open', error: '', code: '', needsRepair: false, epoch: this.status.get().epoch + 1 });
      this.startHeartbeat();
      this.commands.flush();
      this.events.onOpen?.(this);
    };
    const failVerification = (error: unknown) => {
      if (!isCurrent()) return;
      const failure = describeTransportFailure(error)
        ?? { message: t('link.notVerified'), retryable: false, code: 'protocol_mismatch' as const, needsRepair: true };
      this.socket = null;
      socket.close();
      this.fail(failure);
    };
    const socket = transport.openSocket({
      query: { historyEncryption: String(HISTORY_ENCRYPTION_CAPABILITY) },
      onOpen: () => {
        if (!isCurrent()) return;
        if (!socket.encrypted) {
          markVerified();
          return;
        }
        // The first sealed frame is a ping: its pong proves the server opened
        // it with the pinned key (a wrong key closes the socket with 4400).
        verification = this.deps.startVerification((text) => socket.send(text), {
          signal: attempt.signal,
          timeoutMs: SOCKET_VERIFICATION_TIMEOUT_MS,
        });
        void verification.done.then(markVerified, failVerification);
      },
      onMessage: (text) => {
        if (!isCurrent()) return;
        this.lastHeardAt = this.deps.now();
        // The verifier alone reads messages until its challenge succeeds.
        if (!verified) {
          verification?.handleMessage(text);
          return;
        }
        this.receive(text);
      },
      onError: (error) => {
        // The socket already closed with 4400; onClose reports it.
        if (error instanceof TransportCryptoError) cryptoFailed = true;
      },
      onClose: (event) => {
        if (!isCurrent()) return;
        this.stopHeartbeat();
        // A verifier still waiting for its pong stops now, not at its timeout.
        if (!verified) verification?.fail();
        this.socket = null;
        this.commands.disconnect();
        this.events.onClose?.(this);
        if (event.code === DEVICE_REVOKED_CLOSE) {
          this.fail({ message: t('link.revoked'), retryable: false, code: 'authentication_failed', needsRepair: true });
        } else if (cryptoFailed) {
          this.fail({ message: t('link.cryptoFailed'), retryable: true, code: 'protocol_mismatch', needsRepair: false });
        } else if (!verified) {
          this.fail({ message: t('conn.failure.websocket_failed'), retryable: true, code: 'websocket_failed', needsRepair: false });
        } else {
          this.patch({ phase: 'closed' });
          this.scheduleReconnect();
        }
      },
    });
    this.socket = socket;
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatMisses = 0;
    const beat = () => {
      this.heartbeatTimer = this.deps.setTimeout(() => {
        if (this.status.get().phase !== 'open') return;
        this.request('server.ping', {}, HEARTBEAT_TIMEOUT_MS).then(() => {
          this.heartbeatMisses = 0;
        }, () => {
          this.heartbeatMisses += 1;
        }).finally(() => {
          if (this.status.get().phase !== 'open') return;
          if (this.heartbeatMisses >= HEARTBEAT_MISSES) {
            this.closeCurrent();
            this.patch({ phase: 'closed' });
            this.scheduleReconnect();
          } else {
            beat();
          }
        });
      }, HEARTBEAT_INTERVAL_MS);
    };
    beat();
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) this.deps.clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private receive(text: string): void {
    // One parse for both the message and its raw fields (the protocol's
    // parseV2Message parses again): every streamed event comes through here.
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return;
    }
    if (!isRecord(raw) || typeof raw.type !== 'string') return;
    const message: V2Message = { id: typeof raw.id === 'string' ? raw.id : undefined, type: raw.type, payload: isRecord(raw.payload) ? raw.payload : {} };
    if (message.type === 'server.result' && message.id) {
      if (this.commands.resolve(message.id, message.payload ?? {})) return;
    }
    if (message.type === 'server.error' && message.id) {
      const payload = message.payload ?? {};
      const code = typeof payload.code === 'string' ? payload.code : '';
      const detail = typeof payload.message === 'string' && payload.message ? payload.message : t('link.commandFailed');
      this.events.onCommandError?.(this, code);
      if (this.commands.reject(message.id, code ? `[${code}] ${detail}` : detail, code)) return;
    }
    this.events.onMessage?.(this, message, raw);
  }

  private fail(failure: TransportFailure): void {
    this.patch({ phase: failure.retryable ? 'closed' : 'error', error: failure.message, code: failure.code, needsRepair: failure.needsRepair });
    if (failure.retryable) this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (!this.wanted) return;
    this.clearReconnect();
    const delay = nextReconnectDelayMs(this.reconnectAttempt, this.deps.random);
    this.reconnectAttempt += 1;
    this.patch({ retryAt: this.deps.now() + delay });
    this.reconnectTimer = this.deps.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.wanted) void this.connect();
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== null) this.deps.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private patch(patch: Partial<LinkStatus>): void {
    this.status.set((status) => ({ ...status, ...patch }));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * With the JS block probe on, the transport also names each request's own
 * synchronous work (`<link> seal <path>`, from 5 ms): sealing the request
 * (a fresh key agreement) and signing it happen before its first await, in
 * plain JavaScript. Without the probe it is the transport itself.
 */
function probedTransport(transport: SecureTransport, name: string): SecureTransport {
  if (!PERF_PROBE) return transport;
  // Delegates rather than spreads: a transport's methods may live on its prototype.
  return {
    mode: transport.mode,
    fetch: (request) => perfTime(`${name} seal ${request.path.split('?')[0]}`, () => transport.fetch(request)),
    fetchStream: (request) => perfTime(`${name} seal ${request.path.split('?')[0]}`, () => transport.fetchStream(request)),
    openSocket: (options) => transport.openSocket(options),
  };
}

/**
 * The transport with each request's sealing run through `pace` (one per
 * turn across the links, `SealPacer`). A request cancelled while it waited
 * is not sealed.
 */
export function pacedTransport(transport: SecureTransport, pace: LinkDeps['pace']): SecureTransport {
  if (!pace) return transport;
  const paced = <T,>(request: SecureRequest, send: () => Promise<T>) => pace(() => {
    if (request.signal?.aborted) return Promise.reject(request.signal.reason);
    return send();
  });
  return {
    mode: transport.mode,
    fetch: (request) => paced(request, () => transport.fetch(request)),
    fetchStream: (request) => paced(request, () => transport.fetchStream(request)),
    openSocket: (options) => transport.openSocket(options),
  };
}
