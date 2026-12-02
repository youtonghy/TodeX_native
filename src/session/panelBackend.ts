import { isListed, isPaired, type BackendProfile } from './backends';
import { createStore, type Store } from './store';

/** Backends a settings page can act on: paired, not disabled and not a node of a group this device is leaving. */
export function panelBackends(profiles: readonly BackendProfile[]): BackendProfile[] {
  return profiles.filter((profile) => isPaired(profile) && !profile.disabled && isListed(profile));
}

/**
 * The backend a backend-scoped settings page (CLI, accounts, agent SSH) acts
 * on, as the desktop's `usePanelBackend`: the picked one while it can be
 * used, else the first usable one. Undefined when none is paired.
 */
export function resolvePanelBackend(profiles: readonly BackendProfile[], picked: string | null): BackendProfile | undefined {
  const usable = panelBackends(profiles);
  return usable.find((profile) => profile.id === picked) ?? usable[0];
}

/** The backend picked on the settings pages, shared between them for this run of the app. */
export const pickedPanelBackend: Store<string | null> = createStore<string | null>(null);
