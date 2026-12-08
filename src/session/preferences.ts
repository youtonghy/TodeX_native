import { useMemo } from 'react';
import { detectLocale, setLocale, SUPPORTED_LOCALES, type Locale } from '../i18n';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, useStore, type Store } from './store';

/** The app's language: the system's, or one picked in Settings. */
export type LanguagePreference = 'system' | Locale;

/** Light or dark: the system's, or one picked in Settings → Appearance. */
export type AppearancePreference = 'system' | 'light' | 'dark';

/** Terminal font sizes offered, as on the desktop (`session/terminalPreferences.ts`). */
export const TERMINAL_FONT_SIZE_MIN = 11;
export const TERMINAL_FONT_SIZE_MAX = 20;
export const TERMINAL_FONT_SIZE_DEFAULT = 13;

/** The terminal cursor's shape, as on the desktop (`TerminalCursorStyle`). */
export type TerminalCursorStyle = 'block' | 'bar' | 'underline';
export const TERMINAL_CURSOR_STYLES: readonly TerminalCursorStyle[] = ['block', 'bar', 'underline'];

/**
 * Where a live view of the agent's desktop tools shows on this device: a
 * workbench tab (the desktop's side panel) or a card above the composer
 * (the desktop's `LiveViewPlacement`, `session/agentDesktopPreferences.ts`).
 */
export type LiveViewPlacement = 'workbench' | 'composer';
export type LiveViewTool = 'browser' | 'computer' | 'camera';

/**
 * Whether each conversation has its own workbench tabs or every conversation
 * of a workspace shares one (the desktop's `WorkbenchSharing`,
 * `session/useWorkbenchSharing.ts`); per conversation by default.
 */
export type WorkbenchSharing = 'conversation' | 'workspace';

/**
 * Optional features the user can show, fold under "More", or turn off (the
 * desktop's `session/featureToggles.ts`). `scheduledConversations` is the
 * composer's scheduled send, only on or off.
 */
export const FEATURE_IDS = ['scheduledConversations', 'terminal', 'kanban', 'arrange'] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];
export type FeatureMode = 'shown' | 'folded' | 'off';
export type FeatureModes = Record<FeatureId, FeatureMode>;
const DEFAULT_FEATURES: FeatureModes = { scheduledConversations: 'shown', terminal: 'shown', kanban: 'shown', arrange: 'shown' };

/**
 * Features built on another one: they act as off while it is (the desktop's
 * `FEATURE_REQUIRES`). The Schedule page is made of scheduled sends.
 */
export const FEATURE_REQUIRES: Partial<Record<FeatureId, FeatureId>> = { arrange: 'scheduledConversations' };

/** The mode a feature acts in, counting the feature it needs (the desktop's `featureModeOf`). */
export function featureModeOf(modes: FeatureModes, id: FeatureId): FeatureMode {
  const needs = FEATURE_REQUIRES[id];
  return needs && modes[needs] === 'off' ? 'off' : modes[id];
}

export type AppPreferences = {
  language: LanguagePreference;
  appearance: AppearancePreference;
  terminalFontSize: number;
  /** The xterm cursor's shape; a block, as on the desktop. */
  terminalCursorStyle: TerminalCursorStyle;
  /**
   * Load the backend's bash/zsh/fish integration into new shells on the
   * backend machine (`shellIntegration` of `terminal.start`); on by default,
   * as on the desktop.
   */
  terminalShellIntegration: boolean;
  /** Conversation alerts on this device (the desktop's `completionNotifications`); off until the user turns them on and the system allows them. */
  notifications: boolean;
  /** Android: keep the backend links open in the background (a foreground service) so alerts keep arriving. */
  backgroundDelivery: boolean;
  /** iOS: running and waiting tasks in the Dynamic Island and on the Lock Screen (`session/liveActivity.ts`). */
  liveActivity: boolean;
  /** The agent browser's live view; the workbench, as on the desktop. */
  browserLiveView: LiveViewPlacement;
  /** Computer Use's live view; above the composer, since the phone's workbench covers the chat. */
  computerLiveView: LiveViewPlacement;
  /** The agent camera's live view; above the composer, as on the desktop and like Computer Use's. */
  cameraLiveView: LiveViewPlacement;
  /** Where each optional feature shows; all shown by default. */
  features: FeatureModes;
  /** Whether the list's "More" row shows its folded features. */
  featuresMoreOpen: boolean;
  /** One workbench per conversation, or one shared by a workspace's conversations. */
  workbenchSharing: WorkbenchSharing;
};

export const DEFAULT_PREFERENCES: AppPreferences = {
  language: 'system',
  appearance: 'system',
  terminalFontSize: TERMINAL_FONT_SIZE_DEFAULT,
  terminalCursorStyle: 'block',
  terminalShellIntegration: true,
  notifications: false,
  backgroundDelivery: true,
  liveActivity: true,
  browserLiveView: 'workbench',
  computerLiveView: 'composer',
  cameraLiveView: 'composer',
  features: DEFAULT_FEATURES,
  featuresMoreOpen: false,
  workbenchSharing: 'conversation',
};

const PREFERENCES_KEY = 'preferences.v1';
const PREFERENCE_KEYS: readonly (keyof AppPreferences)[] = ['language', 'appearance', 'terminalFontSize', 'terminalCursorStyle', 'terminalShellIntegration', 'notifications', 'backgroundDelivery', 'liveActivity', 'browserLiveView', 'computerLiveView', 'cameraLiveView', 'features', 'featuresMoreOpen', 'workbenchSharing'];

function readPlacement(value: unknown, fallback: LiveViewPlacement): LiveViewPlacement {
  return value === 'workbench' || value === 'composer' ? value : fallback;
}

const isFeatureMode = (value: unknown): value is FeatureMode => value === 'shown' || value === 'folded' || value === 'off';

function readFeatures(value: unknown): FeatureModes {
  const saved: Record<string, unknown> = value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : {};
  const mode = (id: FeatureId): FeatureMode => {
    const item = saved[id];
    return isFeatureMode(item) ? item : DEFAULT_FEATURES[id];
  };
  return {
    scheduledConversations: mode('scheduledConversations'),
    terminal: mode('terminal'),
    kanban: mode('kanban'),
    arrange: mode('arrange'),
  };
}

function readCursorStyle(value: unknown): TerminalCursorStyle {
  return TERMINAL_CURSOR_STYLES.find((style) => style === value) ?? DEFAULT_PREFERENCES.terminalCursorStyle;
}

function readAppearance(value: unknown): AppearancePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function readLanguage(value: unknown): LanguagePreference {
  return SUPPORTED_LOCALES.find((locale) => locale === value) ?? 'system';
}

/** A size in range, rounded; anything else is the default. */
export function clampTerminalFontSize(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(TERMINAL_FONT_SIZE_MAX, Math.max(TERMINAL_FONT_SIZE_MIN, Math.round(value)))
    : TERMINAL_FONT_SIZE_DEFAULT;
}

/**
 * Per-device app preferences, never synced: the language (applied with
 * `setLocale`), light or dark (applied by `AppProviders`), the terminal's font size, cursor and shell integration, the notification switches, where
 * the agent's live views show and the optional features' modes. Saved on every change; a value
 * changed before the saved ones loaded wins over them.
 */
export class PreferenceStore {
  readonly state: Store<AppPreferences> = createStore<AppPreferences>(DEFAULT_PREFERENCES);
  private changed = new Set<keyof AppPreferences>();

  constructor(
    private readonly kv: KeyValueStore = keyValueStore,
    private readonly applyLocale: (locale: Locale) => void = setLocale,
    private readonly systemLocale: () => Locale = detectLocale,
  ) {}

  async hydrate(): Promise<void> {
    // An unreadable entry leaves the defaults.
    const value = await this.kv.getJson(PREFERENCES_KEY).catch(() => null);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const saved = Object.fromEntries(Object.entries(value));
      const loaded: AppPreferences = {
        language: readLanguage(saved.language),
        appearance: readAppearance(saved.appearance),
        terminalFontSize: clampTerminalFontSize(saved.terminalFontSize),
        terminalCursorStyle: readCursorStyle(saved.terminalCursorStyle),
        terminalShellIntegration: saved.terminalShellIntegration !== false,
        notifications: saved.notifications === true,
        backgroundDelivery: saved.backgroundDelivery !== false,
        liveActivity: saved.liveActivity !== false,
        browserLiveView: readPlacement(saved.browserLiveView, DEFAULT_PREFERENCES.browserLiveView),
        computerLiveView: readPlacement(saved.computerLiveView, DEFAULT_PREFERENCES.computerLiveView),
        cameraLiveView: readPlacement(saved.cameraLiveView, DEFAULT_PREFERENCES.cameraLiveView),
        features: readFeatures(saved.features),
        featuresMoreOpen: saved.featuresMoreOpen === true,
        workbenchSharing: saved.workbenchSharing === 'workspace' ? 'workspace' : 'conversation',
      };
      this.state.set((current) => ({
        language: this.changed.has('language') ? current.language : loaded.language,
        appearance: this.changed.has('appearance') ? current.appearance : loaded.appearance,
        terminalFontSize: this.changed.has('terminalFontSize') ? current.terminalFontSize : loaded.terminalFontSize,
        terminalCursorStyle: this.changed.has('terminalCursorStyle') ? current.terminalCursorStyle : loaded.terminalCursorStyle,
        terminalShellIntegration: this.changed.has('terminalShellIntegration') ? current.terminalShellIntegration : loaded.terminalShellIntegration,
        notifications: this.changed.has('notifications') ? current.notifications : loaded.notifications,
        backgroundDelivery: this.changed.has('backgroundDelivery') ? current.backgroundDelivery : loaded.backgroundDelivery,
        liveActivity: this.changed.has('liveActivity') ? current.liveActivity : loaded.liveActivity,
        browserLiveView: this.changed.has('browserLiveView') ? current.browserLiveView : loaded.browserLiveView,
        computerLiveView: this.changed.has('computerLiveView') ? current.computerLiveView : loaded.computerLiveView,
        cameraLiveView: this.changed.has('cameraLiveView') ? current.cameraLiveView : loaded.cameraLiveView,
        features: this.changed.has('features') ? current.features : loaded.features,
        featuresMoreOpen: this.changed.has('featuresMoreOpen') ? current.featuresMoreOpen : loaded.featuresMoreOpen,
        workbenchSharing: this.changed.has('workbenchSharing') ? current.workbenchSharing : loaded.workbenchSharing,
      }));
    }
    this.applyLanguage();
  }

  setLanguage(language: LanguagePreference): void {
    this.update({ language });
    this.applyLanguage();
  }

  setAppearance(appearance: AppearancePreference): void {
    this.update({ appearance });
  }

  setTerminalFontSize(size: number): void {
    this.update({ terminalFontSize: clampTerminalFontSize(size) });
  }

  setTerminalCursorStyle(style: TerminalCursorStyle): void {
    this.update({ terminalCursorStyle: readCursorStyle(style) });
  }

  /** Applies to terminals started from now on; running shells keep theirs. */
  setTerminalShellIntegration(enabled: boolean): void {
    this.update({ terminalShellIntegration: enabled });
  }

  /** Turns conversation alerts on or off; the caller asks the system first (`NotificationService.setEnabled`). */
  setNotifications(enabled: boolean): void {
    this.update({ notifications: enabled });
  }

  setBackgroundDelivery(enabled: boolean): void {
    this.update({ backgroundDelivery: enabled });
  }

  setLiveActivity(enabled: boolean): void {
    this.update({ liveActivity: enabled });
  }

  setLiveView(tool: LiveViewTool, placement: LiveViewPlacement): void {
    this.update(tool === 'browser' ? { browserLiveView: placement }
      : tool === 'computer' ? { computerLiveView: placement }
        : { cameraLiveView: placement });
  }

  setFeatureMode(id: FeatureId, mode: FeatureMode): void {
    const { features } = this.state.get();
    if (features[id] !== mode) this.update({ features: { ...features, [id]: mode } });
  }

  setFeaturesMoreOpen(open: boolean): void {
    if (this.state.get().featuresMoreOpen !== open) this.update({ featuresMoreOpen: open });
  }

  setWorkbenchSharing(sharing: WorkbenchSharing): void {
    if (sharing !== 'conversation' && sharing !== 'workspace') return;
    if (this.state.get().workbenchSharing !== sharing) this.update({ workbenchSharing: sharing });
  }

  /** The locale the app shows: the picked one, else the system's. */
  resolvedLocale(): Locale {
    const { language } = this.state.get();
    return language === 'system' ? this.systemLocale() : language;
  }

  private applyLanguage(): void {
    this.applyLocale(this.resolvedLocale());
  }

  private update(patch: Partial<AppPreferences>): void {
    for (const key of PREFERENCE_KEYS) if (key in patch) this.changed.add(key);
    const next = { ...this.state.get(), ...patch };
    this.state.set(next);
    void this.kv.setJson(PREFERENCES_KEY, next).catch(() => undefined);
  }
}

export const preferences = new PreferenceStore();

export function useLanguagePreference(): LanguagePreference {
  return useStore(preferences.state, (state) => state.language);
}

export function useAppearancePreference(): AppearancePreference {
  return useStore(preferences.state, (state) => state.appearance);
}

/** The terminal font size picked in Settings (points). */
export function useTerminalFontSize(): number {
  return useStore(preferences.state, (state) => state.terminalFontSize);
}

/** The terminal cursor's shape picked in Settings. */
export function useTerminalCursorStyle(): TerminalCursorStyle {
  return useStore(preferences.state, (state) => state.terminalCursorStyle);
}

/** Whether new shells on the backend machine load the shell integration. */
export function useTerminalShellIntegration(): boolean {
  return useStore(preferences.state, (state) => state.terminalShellIntegration);
}

/** The notification switches from Settings. */
export function useNotificationPreferences(): { notifications: boolean; backgroundDelivery: boolean } {
  const notifications = useStore(preferences.state, (state) => state.notifications);
  const backgroundDelivery = useStore(preferences.state, (state) => state.backgroundDelivery);
  return { notifications, backgroundDelivery };
}

/** Whether the Live Activity (iOS) shows the tasks. */
export function useLiveActivityPreference(): boolean {
  return useStore(preferences.state, (state) => state.liveActivity);
}

/** Where the agent browser's, Computer Use's and the agent camera's live views show on this device. */
export function useLiveViewPlacements(): Record<LiveViewTool, LiveViewPlacement> {
  const browser = useStore(preferences.state, (state) => state.browserLiveView);
  const computer = useStore(preferences.state, (state) => state.computerLiveView);
  const camera = useStore(preferences.state, (state) => state.cameraLiveView);
  return useMemo(() => ({ browser, computer, camera }), [browser, computer, camera]);
}

/** Per-device feature modes (Settings → Features); never synced to the backend. */
export function useFeatureModes(): FeatureModes {
  return useStore(preferences.state, (state) => state.features);
}

/** Whether the optional feature shows anywhere (shown or folded), counting the feature it needs. */
export function useFeatureEnabled(id: FeatureId): boolean {
  return useStore(preferences.state, (state) => featureModeOf(state.features, id) !== 'off');
}

export function useFeaturesMoreOpen(): boolean {
  return useStore(preferences.state, (state) => state.featuresMoreOpen);
}

/** Whether workbench tabs are per conversation or shared per workspace (Settings → General). */
export function useWorkbenchSharing(): WorkbenchSharing {
  return useStore(preferences.state, (state) => state.workbenchSharing);
}
