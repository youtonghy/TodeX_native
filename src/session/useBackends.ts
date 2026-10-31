import { backends, type BackendProfile, type BackendsState } from './backends';
import { useStore } from './store';

export function useBackends(): BackendsState {
  return useStore(backends.state);
}

export function useBackend(id: string | undefined): BackendProfile | undefined {
  return useStore(backends.state, (state) => state.profiles.find((profile) => profile.id === id));
}
