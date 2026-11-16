import { useMemo } from 'react';
import { meshGroups } from '.';
import { backends } from './backends';
import { links } from './links';
import type { MeshGroupView, MeshJoinView, MeshState } from './meshGroups';
import { useStore } from './store';

/** Whether there is anything to show: a backend (point-to-point or a group
 * node) or a group whose nodes are not set up yet. Neither is required. */
export function useHasBackendsOrGroups(): boolean {
  const hasProfiles = useStore(backends.state, (state) => state.profiles.length > 0);
  const hasGroups = useStore(meshGroups.state, (state) => state.groups.length > 0);
  return hasProfiles || hasGroups;
}

/** The device groups as the settings page shows them, following profiles and link states. */
export function useMeshGroups(): { state: MeshState; groups: MeshGroupView[]; joinRequests: MeshJoinView[] } {
  const state = useStore(meshGroups.state);
  const statuses = useStore(links.statuses);
  const { profiles } = useStore(backends.state);
  return useMemo(() => ({
    state,
    groups: meshGroups.views(statuses, profiles),
    joinRequests: meshGroups.joinViews(),
    // `joinViews` reads the state the store just gave this render.
  }), [state, statuses, profiles]);
}
