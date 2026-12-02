import { useMemo } from 'react';
import { backends, isListed, type BackendProfile, type BackendsState } from './backends';
import { useStore } from './store';

export function useBackends(): BackendsState {
  return useStore(backends.state);
}

export function useBackend(id: string | undefined): BackendProfile | undefined {
  return useStore(backends.state, (state) => state.profiles.find((profile) => profile.id === id));
}

/** The profiles shown with their conversations and in pickers (`isListed`):
 * nodes of a group this device is leaving are left out. */
export function useListedBackends(): BackendProfile[] {
  const { profiles } = useBackends();
  return useMemo(() => profiles.filter(isListed), [profiles]);
}
