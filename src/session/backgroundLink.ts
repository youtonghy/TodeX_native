import { AppState } from 'react-native';
import type { AppStateSource } from './links';
import type { ReadableStore } from './notifications';

/** Android's foreground service (`modules/background-link`); a fake in tests. */
export type BackgroundService = {
  isSupported: () => boolean;
  isRunning: () => boolean;
  start: (title: string, text: string, stopLabel: string) => boolean;
  stop: () => void;
  /** The user stopped it from its notification. */
  onStopped: (listener: () => void) => () => void;
  /** iOS: ask for background time when the app leaves the foreground. */
  setBackgroundTime?: (enabled: boolean) => void;
};

export type BackgroundLinkDeps = {
  service: BackgroundService;
  preferences: {
    state: ReadableStore<{ notifications: boolean; backgroundDelivery: boolean }>;
    setBackgroundDelivery: (enabled: boolean) => void;
  };
  /** Whether any backend is paired: without one there is nothing to keep open. */
  hasBackends: ReadableStore<boolean>;
  /** `LinkManager`'s background rule. */
  links: { setBackgroundKeepOpen: (condition: () => boolean) => void; backgroundRuleChanged: () => void };
  /** The ongoing notification's texts, in the app's language. */
  texts: () => { title: string; text: string; stop: string };
};

/**
 * Background delivery on Android: while alerts and background delivery are
 * on and a backend is paired, a foreground service keeps the process alive,
 * and the links stay open in the background with no limit instead of closing
 * after `BACKGROUND_LIMIT_MS` (or when the system freezes the app). Android
 * refuses to start the service from the background, so it starts while the
 * app is active and keeps running until the conditions end or the user stops
 * it from its notification (which turns background delivery off). Without the native module (iOS, web, an older
 * build) nothing changes: alerts arrive while the app runs. On iOS, while a
 * backend is paired, leaving the foreground asks for background time, which
 * keeps the links going for about 30 s before iOS suspends the app.
 */
export class BackgroundLinkController {
  private appActive = true;
  private backgroundTime: boolean | null = null;

  constructor(private readonly deps: BackgroundLinkDeps) {}

  /** Whether this build can deliver in the background (the Settings switch shows only then). */
  supported(): boolean {
    return this.deps.service.isSupported();
  }

  attach(appState: AppStateSource = AppState): () => void {
    this.appActive = appState.currentState === 'active' || appState.currentState == null;
    this.deps.links.setBackgroundKeepOpen(() => this.deps.service.isRunning());
    const subscription = appState.addEventListener('change', (state) => {
      this.appActive = state === 'active';
      this.apply();
    });
    const stopPreferences = this.deps.preferences.state.subscribe(() => this.apply());
    const stopBackends = this.deps.hasBackends.subscribe(() => this.apply());
    const stopService = this.deps.service.onStopped(() => {
      this.deps.preferences.setBackgroundDelivery(false);
      this.deps.links.backgroundRuleChanged();
    });
    this.apply();
    return () => {
      subscription.remove();
      stopPreferences();
      stopBackends();
      stopService();
    };
  }

  private wanted(): boolean {
    const { notifications, backgroundDelivery } = this.deps.preferences.state.get();
    return this.supported() && notifications && backgroundDelivery && this.deps.hasBackends.get();
  }

  private apply(): void {
    const { service } = this.deps;
    const backgroundTime = this.deps.hasBackends.get();
    if (service.setBackgroundTime && backgroundTime !== this.backgroundTime) {
      this.backgroundTime = backgroundTime;
      service.setBackgroundTime(backgroundTime);
    }
    const running = service.isRunning();
    if (this.wanted()) {
      if (running || !this.appActive) return;
      const { title, text, stop } = this.deps.texts();
      if (service.start(title, text, stop)) this.deps.links.backgroundRuleChanged();
    } else if (running) {
      service.stop();
      this.deps.links.backgroundRuleChanged();
    }
  }
}
