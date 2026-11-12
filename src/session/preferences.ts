import { detectLocale, setLocale, SUPPORTED_LOCALES, type Locale } from '../i18n';
import { keyValueStore, type KeyValueStore } from '../platform/storage';
import { createStore, useStore, type Store } from './store';

/** The app's language: the system's, or one picked in Settings. */
export type LanguagePreference = 'system' | Locale;

/** Terminal font sizes offered, as on the desktop (`session/terminalPreferences.ts`). */
export const TERMINAL_FONT_SIZE_MIN = 11;
export const TERMINAL_FONT_SIZE_MAX = 20;
export const TERMINAL_FONT_SIZE_DEFAULT = 13;

export type AppPreferences = {
  language: LanguagePreference;
  terminalFontSize: number;
};

export const DEFAULT_PREFERENCES: AppPreferences = { language: 'system', terminalFontSize: TERMINAL_FONT_SIZE_DEFAULT };

const PREFERENCES_KEY = 'preferences.v1';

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
 * `setLocale`) and the terminal font size. Saved on every change; a value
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
      const loaded: AppPreferences = { language: readLanguage(saved.language), terminalFontSize: clampTerminalFontSize(saved.terminalFontSize) };
      this.state.set((current) => ({
        language: this.changed.has('language') ? current.language : loaded.language,
        terminalFontSize: this.changed.has('terminalFontSize') ? current.terminalFontSize : loaded.terminalFontSize,
      }));
    }
    this.applyLanguage();
  }

  setLanguage(language: LanguagePreference): void {
    this.update({ language });
    this.applyLanguage();
  }

  setTerminalFontSize(size: number): void {
    this.update({ terminalFontSize: clampTerminalFontSize(size) });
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
    for (const key of Object.keys(patch)) {
      if (key === 'language' || key === 'terminalFontSize') this.changed.add(key);
    }
    const next = { ...this.state.get(), ...patch };
    this.state.set(next);
    void this.kv.setJson(PREFERENCES_KEY, next).catch(() => undefined);
  }
}

export const preferences = new PreferenceStore();

export function useLanguagePreference(): LanguagePreference {
  return useStore(preferences.state, (state) => state.language);
}

/** The terminal font size picked in Settings (points). */
export function useTerminalFontSize(): number {
  return useStore(preferences.state, (state) => state.terminalFontSize);
}
