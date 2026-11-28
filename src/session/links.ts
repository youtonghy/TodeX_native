import { AppState, type AppStateStatus } from 'react-native';
import { nativeFetch, nativeWebSocket } from '../platform/fetch';
import { backends as defaultBackends, isPaired, type BackendProfile, type BackendStore } from './backends';
import { BackendLink, INITIAL_LINK_STATUS, defaultLinkDeps, type LinkDeps, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import { SealPacer } from './sealPacer';
import { createStore, type Store } from './store';
import { perfTime } from '../dev/jsBlockProbe';

/** What makes a link reusable: the same address, device key and pin. */
function linkKey(profile: BackendProfile): string {
  return JSON.stringify([profile.serverUrl, profile.deviceSecret, profile.encryptionProtocol, profile.encryptionPublicKey, profile.transportVerified]);
}

/** What the manager needs from React Native's `AppState`. */
export type AppStateSource = {
  readonly currentState: AppStateStatus | string | null | undefined;
  addEventListener: (type: 'change', listener: (state: AppStateStatus) => void) => { remove: () => void };
};

/**
 * The links stay open in the background until the system freezes or ends the
 * app (iOS suspends it once its background time runs out, see
 * `modules/background-link`), so alerts keep arriving while the process runs.
 * A device that never freezes a backgrounded app has them closed after this
 * long instead; returning reconnects. No limit while the keep-open condition
 * holds (Android's background link service, see `setBackgroundKeepOpen`).
 */
export const BACKGROUND_LIMIT_MS = 10 * 60_000;

type Entry = { link: BackendLink; key: string; unsubscribe: () => void };

/**
 * One `BackendLink` per paired backend, kept in step with the profiles: a
 * changed address or key replaces the link, a removed or unpaired backend
 * drops it. Every enabled backend stays connected at once, as on the
 * desktop, while the app is in the foreground.
 */
export class LinkManager {
  readonly statuses: Store<Record<string, LinkStatus>> = createStore<Record<string, LinkStatus>>({});
  /** Backends the user disconnected by hand (the desktop's Disconnect): they stay
   * closed, through foreground changes too, until `connect`. Not saved. */
  readonly disconnected: Store<readonly string[]> = createStore<readonly string[]>([]);
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<LinkEvents>();
  private foreground = true;
  private appState: string = 'active';
  private backgroundTimer: unknown = null;
  private keepOpenInBackground: () => boolean = () => false;
  /** Every link's sealed requests, one per turn while in the foreground. */
  private readonly pacer: SealPacer;
  private readonly linkDeps: LinkDeps;
  /** Links waiting to start, one per timer turn (`startSoon`). */
  private starting: BackendLink[] = [];
  private startScheduled = false;

  constructor(
    private readonly backends: BackendStore = defaultBackends,
    private readonly deps: LinkDeps = { ...defaultLinkDeps, fetchImpl: nativeFetch, WebSocketImpl: nativeWebSocket },
  ) {
    this.pacer = new SealPacer(deps.setTimeout, () => this.appState === 'active');
    this.linkDeps = { ...deps, pace: deps.pace ?? ((seal) => this.pacer.run(seal)) };
  }

  /** Starts following the profiles and the app's foreground state; returns a stop function. */
  attach(appState: AppStateSource = AppState): () => void {
    this.foreground = appState.currentState !== 'background';
    this.appState = appState.currentState ?? 'active';
    const unsubscribeProfiles = this.backends.state.subscribe(() => this.sync());
    const subscription = appState.addEventListener('change', (state) => this.onAppState(state));
    this.sync();
    return () => {
      unsubscribeProfiles();
      subscription.remove();
      this.clearBackgroundTimer();
      for (const id of [...this.entries.keys()]) this.drop(id);
    };
  }

  /** Subscribes to every link's events. */
  listen(listener: LinkEvents): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  link(id: string): LinkHandle | undefined {
    return this.entries.get(id)?.link;
  }

  /** Sends an event-answered command to one backend; false when its link is not open. */
  send(id: string, type: string, payload: Record<string, unknown>, idPrefix?: string): boolean {
    return this.entries.get(id)?.link.send(type, payload, idPrefix) ?? false;
  }

  /** The tenant a backend's commands name (`tenantId` in `terminal.*` payloads). */
  tenantId(id: string): string {
    return this.entries.get(id)?.link.profile.tenantId || 'local';
  }

  retry(id: string): void {
    this.connect(id);
  }

  /** Closes a backend's link and keeps it closed until `connect`. */
  disconnect(id: string): void {
    if (!this.entries.has(id)) return;
    if (!this.isDisconnected(id)) this.disconnected.set((ids) => [...ids, id]);
    this.entries.get(id)?.link.stop();
  }

  /** Connects a backend now: after a manual disconnect, or skipping a scheduled retry. */
  connect(id: string): void {
    if (this.isDisconnected(id)) this.disconnected.set((ids) => ids.filter((item) => item !== id));
    if (this.foreground) this.entries.get(id)?.link.retryNow();
  }

  isDisconnected(id: string): boolean {
    return this.disconnected.get().includes(id);
  }

  /**
   * The links stay open in the background while `condition` holds (a service
   * keeps the process running); call `backgroundRuleChanged` when its answer
   * changes.
   */
  setBackgroundKeepOpen(condition: () => boolean): void {
    this.keepOpenInBackground = condition;
    this.backgroundRuleChanged();
  }

  /** Re-applies the background rule: a backgrounded app whose links no longer may stay open closes them after the usual limit. */
  backgroundRuleChanged(): void {
    if (this.appState === 'background' && this.foreground && !this.keepOpenInBackground()) this.scheduleBackgroundClose();
  }

  private sync(): void {
    const { profiles } = this.backends.state.get();
    const wanted = new Map(profiles.filter((profile) => isPaired(profile) && !profile.disabled).map((profile) => [profile.id, profile]));
    if (this.disconnected.get().some((id) => !wanted.has(id))) this.disconnected.set((ids) => ids.filter((id) => wanted.has(id)));
    for (const id of [...this.entries.keys()]) {
      const profile = wanted.get(id);
      if (!profile || this.entries.get(id)?.key !== linkKey(profile)) this.drop(id);
    }
    for (const profile of wanted.values()) {
      if (this.entries.has(profile.id)) continue;
      const link = new BackendLink(profile, this.linkDeps, this.fanOut());
      const unsubscribe = link.status.subscribe(() => this.publish(profile.id, link.status.get()));
      this.entries.set(profile.id, { link, key: linkKey(profile), unsubscribe });
      this.publish(profile.id, link.status.get());
      if (this.foreground && !this.isDisconnected(profile.id)) this.startSoon(link);
    }
  }

  /**
   * Starts links one per timer turn. A link's start runs work in plain
   * JavaScript before its first await (the device key's first use, the
   * pinned key's check), and starting every backend at once held the JS
   * thread for one long block at start-up, the first frame's work included.
   * Outside the foreground it starts at once: Android stops JS timers there.
   */
  private startSoon(link: BackendLink): void {
    if (this.appState !== 'active') {
      link.start();
      return;
    }
    this.starting.push(link);
    if (this.startScheduled) return;
    this.startScheduled = true;
    this.deps.setTimeout(() => this.startNext(), 0);
  }

  private startNext(): void {
    const link = this.starting.shift();
    if (!link) {
      this.startScheduled = false;
      return;
    }
    // Dropped, disconnected or sent to the background meanwhile: not started here.
    if (this.entries.get(link.id)?.link === link && this.foreground && !this.isDisconnected(link.id)) link.start();
    this.deps.setTimeout(() => this.startNext(), 0);
  }

  private drop(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    entry.unsubscribe();
    entry.link.dispose();
    this.statuses.set(({ [id]: _removed, ...rest }) => rest);
  }

  private publish(id: string, status: LinkStatus): void {
    if (!this.entries.has(id)) return;
    this.statuses.set((statuses) => ({ ...statuses, [id]: status }));
  }

  private fanOut(): LinkEvents {
    return {
      onOpen: (link) => this.listeners.forEach((listener) => listener.onOpen?.(link)),
      onMessage: (link, message, raw) => this.listeners.forEach((listener) => listener.onMessage?.(link, message, raw)),
      onCommandError: (link, code) => this.listeners.forEach((listener) => listener.onCommandError?.(link, code)),
      onClose: (link) => this.listeners.forEach((listener) => listener.onClose?.(link)),
    };
  }

  private onAppState(state: AppStateStatus): void {
    this.appState = state;
    // Timers may stop now: nothing may wait for one.
    if (state !== 'active') this.pacer.flush();
    if (state === 'active') perfTime('links active', () => this.onActive());
    else if (state === 'background') this.scheduleBackgroundClose();
  }

  private onActive(): void {
    this.foreground = true;
    this.clearBackgroundTimer();
    // Reconnect at once instead of waiting out a back-off; a link that
    // still looks open is checked, since a frozen socket may be dead (one
    // silent past `LINK_SILENCE_LIMIT_MS` reconnects without a ping; a
    // frozen app runs no timers, so this also covers one frozen past
    // `BACKGROUND_LIMIT_MS` whose close never ran).
    for (const { link } of this.entries.values()) {
      if (this.isDisconnected(link.id)) continue;
      if (link.status.get().phase !== 'open') link.retryNow();
      else void link.checkAlive();
    }
  }

  private scheduleBackgroundClose(): void {
    if (this.backgroundTimer !== null) return;
    this.backgroundTimer = this.deps.setTimeout(() => {
      this.backgroundTimer = null;
      // Checked when the limit ends: the service may have started meanwhile.
      if (this.keepOpenInBackground()) return;
      this.foreground = false;
      for (const { link } of this.entries.values()) link.stop();
    }, BACKGROUND_LIMIT_MS);
  }

  private clearBackgroundTimer(): void {
    if (this.backgroundTimer !== null) this.deps.clearTimeout(this.backgroundTimer);
    this.backgroundTimer = null;
  }
}

export const links = new LinkManager();

export { INITIAL_LINK_STATUS };
