import { AppState, type AppStateStatus } from 'react-native';
import { nativeFetch, nativeWebSocket } from '../platform/fetch';
import { backends as defaultBackends, isPaired, type BackendProfile, type BackendStore } from './backends';
import { BackendLink, INITIAL_LINK_STATUS, defaultLinkDeps, type LinkDeps, type LinkEvents, type LinkHandle, type LinkStatus } from './link';
import { createStore, type Store } from './store';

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
 * After this long in the background every socket closes; returning reconnects.
 * Not while the keep-open condition holds (Android's background link service,
 * see `setBackgroundKeepOpen`).
 */
export const BACKGROUND_DISCONNECT_MS = 30_000;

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

  constructor(
    private readonly backends: BackendStore = defaultBackends,
    private readonly deps: LinkDeps = { ...defaultLinkDeps, fetchImpl: nativeFetch, WebSocketImpl: nativeWebSocket },
  ) {}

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

  /** Re-applies the background rule: a backgrounded app whose links no longer may stay open closes them after the usual delay. */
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
      const link = new BackendLink(profile, this.deps, this.fanOut());
      const unsubscribe = link.status.subscribe(() => this.publish(profile.id, link.status.get()));
      this.entries.set(profile.id, { link, key: linkKey(profile), unsubscribe });
      this.publish(profile.id, link.status.get());
      if (this.foreground && !this.isDisconnected(profile.id)) link.start();
    }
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
    if (state === 'active') {
      this.foreground = true;
      this.clearBackgroundTimer();
      // Reconnect at once instead of waiting out a back-off; a link that
      // still looks open is pinged, since a suspended socket may be dead.
      for (const { link } of this.entries.values()) {
        if (this.isDisconnected(link.id)) continue;
        if (link.status.get().phase !== 'open') link.retryNow();
        else void link.checkAlive();
      }
      return;
    }
    if (state === 'background') this.scheduleBackgroundClose();
  }

  private scheduleBackgroundClose(): void {
    if (this.backgroundTimer !== null) return;
    this.backgroundTimer = this.deps.setTimeout(() => {
      this.backgroundTimer = null;
      // Checked when the delay ends: the service may have stopped meanwhile.
      if (this.keepOpenInBackground()) return;
      this.foreground = false;
      for (const { link } of this.entries.values()) link.stop();
    }, BACKGROUND_DISCONNECT_MS);
  }

  private clearBackgroundTimer(): void {
    if (this.backgroundTimer !== null) this.deps.clearTimeout(this.backgroundTimer);
    this.backgroundTimer = null;
  }
}

export const links = new LinkManager();

export { INITIAL_LINK_STATUS };
