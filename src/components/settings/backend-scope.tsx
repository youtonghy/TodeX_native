import { router } from 'expo-router';
import { useCallback, type ReactNode } from 'react';
import { View } from 'react-native';
import type { V2ApiClient } from '@todex/protocol/v2';
import { useT } from '../../i18n';
import type { BackendProfile } from '../../session/backends';
import type { LinkStatus } from '../../session/link';
import { links } from '../../session/links';
import { panelBackends, pickedPanelBackend, resolvePanelBackend } from '../../session/panelBackend';
import { useStore } from '../../session/store';
import { useBackends } from '../../session/useBackends';
import { useLinkStatus } from '../../session/useLinks';
import { ListGroup, ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { Button, ButtonText } from '../ui/button';
import { SelectMenu } from './select-menu';

export type PanelBackend = {
  profile: BackendProfile | undefined;
  /** Paired, enabled backends the picker offers. */
  usable: BackendProfile[];
  status: LinkStatus;
  /** Its link is open: requests can be sent. */
  open: boolean;
  /** REST over the backend's sealed link; null until a connect built it. */
  api: () => V2ApiClient | null;
  setBackendId: (id: string) => void;
};

/** The backend a backend-scoped settings page acts on (the desktop's `usePanelBackend`). */
export function usePanelBackend(): PanelBackend {
  const { profiles } = useBackends();
  const picked = useStore(pickedPanelBackend);
  const profile = resolvePanelBackend(profiles, picked);
  const backendId = profile?.id;
  const status = useLinkStatus(backendId ?? '');
  const api = useCallback(() => (backendId ? links.link(backendId)?.api() ?? null : null), [backendId]);
  return {
    profile,
    usable: panelBackends(profiles),
    status,
    open: Boolean(backendId) && status.phase === 'open',
    api,
    setBackendId: (id) => pickedPanelBackend.set(id),
  };
}

/** The backend picker heading a backend-scoped page; nothing with a single backend (the desktop's `BackendScopeRow`). */
export function BackendScopeRow({ backend }: { backend: PanelBackend }) {
  const t = useT();
  if (backend.usable.length < 2 || !backend.profile) return null;
  return (
    <ListGroup>
      <ListGroupItem
        title={t('backendSelect.label')}
        description={t('backendSelect.settingsHint')}
        suffix={(
          <SelectMenu
            label={t('backendSelect.label')}
            value={backend.profile.id}
            options={backend.usable.map((profile) => ({ id: profile.id, label: profile.name }))}
            onChange={backend.setBackendId}
          />
        )}
      />
    </ListGroup>
  );
}

/** Shows `children` once the page's backend is connected; otherwise why not, and how to fix it. */
export function BackendGate({ backend, children }: { backend: PanelBackend; children: ReactNode }) {
  const t = useT();
  const { profile, status, open } = backend;
  if (!profile) {
    return (
      <Notice status="warning" description={t('settingsPage.noBackend')}>
        <View className="flex-row">
          <Button size="sm" variant="secondary" onPress={() => router.push('/backends')}><ButtonText>{t('settings.backendConnections')}</ButtonText></Button>
        </View>
      </Notice>
    );
  }
  if (open) return children;
  return (
    <Notice status="warning" description={status.error || t('settingsPage.backendOffline', { name: profile.name })}>
      {!status.needsRepair && status.phase !== 'connecting' ? (
        <View className="flex-row">
          <Button size="sm" variant="secondary" onPress={() => links.connect(profile.id)}><ButtonText>{t('settings.connect')}</ButtonText></Button>
        </View>
      ) : null}
    </Notice>
  );
}
