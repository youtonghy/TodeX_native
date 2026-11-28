import type { AgentBrowserEngine, AgentBrowserHostApproval, AgentBrowserInstall, AgentBrowserProfile, AgentBrowserProfiles } from '@todex/protocol/agentDesktop';
import type { V2ApiClient } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { Icon, iconSource } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { useNotify } from '../../../components/notify';
import { ProgressRing } from '../../../components/progress-ring';
import {
  LiveViewPlacementRow,
  RowHint,
  SettingsStatus,
  useAgentDesktopSettings,
  useLeaveWhenOff,
} from '../../../components/settings/agent-desktop-parts';
import { BackendGate, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { SettingsSection } from '../../../components/settings/section';
import { SelectMenu } from '../../../components/settings/select-menu';
import { Tag } from '../../../components/tag';
import { useT } from '../../../i18n';
import { percent, profileUsers, workspaceProfileKey, type ProfileWorkspace } from '../../../session/agentDesktopSettings';
import { NONE_WORKSPACE_ID, orderedWorkspaces } from '../../../session/conversations';
import { useBackendConversations } from '../../../session/useConversations';
import { Button } from '../../../components/beui/beui/components/button';
import { Input } from '../../../components/beui/beui/components/input';

const EMPTY_PROFILES: AgentBrowserProfiles = { profiles: [], workspaces: {} };
const ENGINE_LABELS = { chromium: 'agentBrowser.engineChromium', kitesurf: 'agentBrowser.engineKitesurf' } as const;
const HOST_APPROVAL_LABELS = { ask: 'agentBrowser.hostApprovalAsk', auto: 'agentBrowser.hostApprovalAuto' } as const;

/** One engine's install on the backend's computer: version, download progress, or an install button (the desktop's `EngineInstallRow`). */
function EngineInstallRow({ name, install, saving, downloading, missing, onInstall }: {
  name: string;
  install: AgentBrowserInstall;
  saving: boolean;
  /** Description while downloading. */
  downloading: string;
  /** Description while not installed. */
  missing: string;
  onInstall: () => void;
}) {
  const t = useT();
  const progress = percent(install.progress);
  return (
    <ListGroupItem
      prefix={<Icon name="globe-outline" size={20} className="text-muted" />}
      title={name}
      description={install.installed ? t('agentBrowser.chromiumVersion', { version: install.version }) : install.downloading ? downloading : missing}
      suffix={install.installed ? (
        <Tag tone="success">{t('agentDesktop.statusReady')}</Tag>
      ) : install.downloading ? (
        <ProgressRing value={progress / 100} size={24} accessibilityLabel={downloading} />
      ) : (
        <Button size="sm" variant="secondary" disabled={saving} onPress={onInstall}>{t('agentBrowser.install')}</Button>
      )}
    />
  );
}

/**
 * The agent browser's page (the desktop's `AgentBrowserSettings`): where its
 * live view shows, its Chromium on the backend's computer, and the browser
 * profiles that keep each workspace's cookies and storage apart. The desktop
 * picks a profile for its open workspace; the phone has none, so it lists
 * every workspace of the backend. Profiles can also be renamed here.
 */
export default function AgentBrowserSettingsScreen() {
  const backend = usePanelBackend();
  return <AgentBrowserSettings key={backend.profile?.id} backend={backend} />;
}

function AgentBrowserSettings({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const notify = useNotify();
  const state = useAgentDesktopSettings(backend);
  const { settings, save } = state;
  useLeaveWhenOff(settings);
  const { api, open } = backend;
  const data = useBackendConversations(backend.profile?.id ?? '');
  const workspaces = useMemo<ProfileWorkspace[]>(
    () => orderedWorkspaces(data).filter((workspace) => workspace.id !== NONE_WORKSPACE_ID),
    [data],
  );
  const [profiles, setProfiles] = useState<AgentBrowserProfiles>(EMPTY_PROFILES);
  const [busy, setBusy] = useState(false);
  const [renaming, setRenaming] = useState<AgentBrowserProfile | null>(null);
  const [deleting, setDeleting] = useState<AgentBrowserProfile | null>(null);
  // Sites the agent browser may always open; null on backends without the route.
  const [hosts, setHosts] = useState<string[] | null>(null);

  useEffect(() => {
    const client = open ? api() : null;
    if (!client) return;
    let alive = true;
    client.getAgentBrowserProfiles().then(
      (next) => { if (alive) setProfiles(next); },
      // Older backends have no profiles route; the Chromium section says so.
      () => undefined,
    );
    client.getAgentBrowserHosts().then(
      (next) => { if (alive) setHosts(next.hosts); },
      // Older backends have no hosts route: the section stays hidden.
      () => { if (alive) setHosts(null); },
    );
    return () => { alive = false; };
  }, [api, open]);

  const run = useCallback(async (work: (client: V2ApiClient) => Promise<void>) => {
    const client = api();
    if (!client) return;
    setBusy(true);
    try {
      await work(client);
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('agentDesktop.saveFailed') });
    } finally {
      setBusy(false);
    }
  }, [api, notify, t]);

  const status = settings?.browser;
  const chromium = status?.chromium;
  // Backends without `engine` run Chromium only.
  const engine = status?.engine ?? 'chromium';
  const kitesurf = engine === 'kitesurf' ? status?.engines?.kitesurf : undefined;
  const install = () => { void save((client) => client.installAgentBrowser()); };
  const profileOptions = profiles.profiles.map((profile) => ({ id: profile.id, label: profile.name }));

  return (
    <>
      <Stack.Screen options={{ title: t('agentBrowser.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <BackendGate backend={backend}>
          <SettingsStatus state={state} />
          {settings && !status ? <Notice status="warning" description={t('agentBrowser.legacyBackend')} /> : null}
          {status && chromium ? (
            <>
              <RowHint>{t('agentBrowser.settingsHint', { host: status.host })}</RowHint>
              <ListGroup>
                <LiveViewPlacementRow tool="browser" />
              </ListGroup>

              <SettingsSection title={t('agentBrowser.componentSection')}>
                <ListGroup>
                  {status.engine ? (
                    <ListGroupItem
                      title={t('agentBrowser.engine')}
                      description={<RowHint>{t('agentBrowser.engineHint', { host: status.host })}</RowHint>}
                      wrapSuffix
                      suffix={(
                        <SelectMenu<AgentBrowserEngine>
                          label={t('agentBrowser.engine')}
                          value={engine}
                          isDisabled={state.saving}
                          options={(['chromium', 'kitesurf'] as const).map((id) => ({ id, label: t(ENGINE_LABELS[id]) }))}
                          onChange={(next) => { if (next !== engine) void save((client) => client.setAgentBrowserEngine(next)); }}
                        />
                      )}
                    />
                  ) : null}
                  {kitesurf ? (
                    <>
                      <ListGroupItem title={<RowHint>{t('agentBrowser.kitesurfHint')}</RowHint>} />
                      {kitesurf.supported ? (
                        <EngineInstallRow
                          name="Kitesurf"
                          install={kitesurf}
                          saving={state.saving}
                          downloading={t('agentBrowser.kitesurfDownloading', { progress: percent(kitesurf.progress) })}
                          missing={t('agentBrowser.kitesurfMissing')}
                          onInstall={install}
                        />
                      ) : null}
                      {kitesurf.error ? <ListGroupItem title={<RowHint tone="danger">{kitesurf.error}</RowHint>} /> : null}
                      {status.reason && (kitesurf.installed || !kitesurf.supported) ? <ListGroupItem title={<RowHint>{status.reason}</RowHint>} /> : null}
                    </>
                  ) : (
                    <>
                      <EngineInstallRow
                        name="Chromium"
                        install={chromium}
                        saving={state.saving}
                        downloading={t('agentBrowser.chromiumDownloading', { progress: percent(chromium.progress) })}
                        missing={t('agentBrowser.chromiumMissing')}
                        onInstall={install}
                      />
                      {chromium.error ? <ListGroupItem title={<RowHint tone="danger">{chromium.error}</RowHint>} /> : null}
                      {status.reason && chromium.installed ? <ListGroupItem title={<RowHint>{status.reason}</RowHint>} /> : null}
                    </>
                  )}
                </ListGroup>
              </SettingsSection>

              {hosts ? (
                <SettingsSection title={t('agentBrowser.hostsSection')} hint={t('agentBrowser.hostsHint')}>
                  <ListGroup>
                    {/* Backends without `hostApproval` always ask. */}
                    {status.hostApproval ? (
                      <ListGroupItem
                        title={t('agentBrowser.hostApproval')}
                        description={<RowHint>{t(status.hostApproval === 'auto' ? 'agentBrowser.hostApprovalAutoHint' : 'agentBrowser.hostApprovalAskHint')}</RowHint>}
                        wrapSuffix
                        suffix={(
                          <SelectMenu<AgentBrowserHostApproval>
                            label={t('agentBrowser.hostApproval')}
                            value={status.hostApproval}
                            isDisabled={state.saving}
                            options={(['ask', 'auto'] as const).map((id) => ({ id, label: t(HOST_APPROVAL_LABELS[id]) }))}
                            onChange={(next) => { if (next !== status.hostApproval) void save((client) => client.setAgentBrowserHostApproval(next)); }}
                          />
                        )}
                      />
                    ) : null}
                    {hosts.length ? hosts.map((host) => (
                      <ListGroupItem
                        key={host}
                        prefix={<Icon name="link-outline" size={20} className="text-muted" />}
                        title={host}
                        suffix={(
                          <Button
                            size="icon"
                            variant="ghost"
                            accessibilityLabel={t('agentBrowser.hostRemove', { host })}
                            disabled={busy}
                            icon={iconSource('trash-outline')}
                            onPress={() => { void run(async (client) => setHosts((await client.removeAgentBrowserHost(host)).hosts)); }}
                          />
                        )}
                      />
                    )) : <ListGroupItem title={<RowHint>{t('agentBrowser.hostsNone')}</RowHint>} />}
                  </ListGroup>
                </SettingsSection>
              ) : null}

              {workspaces.length && profiles.profiles.length ? (
                <SettingsSection title={t('agentBrowser.workspacesSection')} hint={t('agentDesktop.partitionSwitchHint')}>
                  <ListGroup>
                    {workspaces.map((workspace) => {
                      const key = workspaceProfileKey(workspace);
                      const current = profiles.workspaces[key];
                      // "Created on first use" shows only until the workspace has a profile; it cannot be picked.
                      const options = current ? profileOptions : [{ id: '', label: t('agentDesktop.partitionAuto') }, ...profileOptions];
                      return (
                        <ListGroupItem
                          key={workspace.id}
                          prefix={<Icon name="folder-outline" size={20} className="text-muted" />}
                          title={workspace.name || workspace.path}
                          description={workspace.path && workspace.path !== workspace.name ? workspace.path : undefined}
                          wrapSuffix
                          suffix={(
                            <SelectMenu
                              label={t('agentDesktop.partitionForWorkspace', { workspace: workspace.name || workspace.path })}
                              value={current ?? ''}
                              options={options}
                              isDisabled={busy}
                              onChange={(profileId) => {
                                if (profileId && profileId !== current) void run(async (client) => setProfiles(await client.assignAgentBrowserProfile(key, profileId)));
                              }}
                            />
                          )}
                        />
                      );
                    })}
                  </ListGroup>
                </SettingsSection>
              ) : null}

              <SettingsSection
                title={t('agentBrowser.profilesSection')}
                hint={t(kitesurf ? 'agentBrowser.kitesurfProfilesHint' : 'agentBrowser.profilesHint')}
                action={(
                  <Button size="sm" variant="ghost" disabled={busy} onPress={() => {
                      void run(async (client) => {
                        await client.createAgentBrowserProfile(t('agentDesktop.partitionDefaultName', { n: profiles.profiles.length + 1 }));
                        setProfiles(await client.getAgentBrowserProfiles());
                      });
                    }} startIcon={iconSource('add')}>{t('agentDesktop.partitionNew')}</Button>
                )}
              >
                <ListGroup>
                  {profiles.profiles.length ? profiles.profiles.map((profile) => {
                    const used = profileUsers(profiles, profile.id, workspaces);
                    return (
                      <ListGroupItem
                        key={profile.id}
                        prefix={<Icon name="person-outline" size={20} className="text-muted" />}
                        title={profile.name}
                        description={used.length ? used.join(', ') : t('agentDesktop.partitionUnused')}
                        suffix={(
                          <>
                            <Button size="icon" variant="ghost" disabled={busy} accessibilityLabel={t('agentDesktop.partitionRename')} onPress={() => setRenaming(profile)} icon={iconSource('create-outline')} />
                            <Button size="icon" variant="ghost" disabled={busy} accessibilityLabel={t('agentDesktop.partitionDelete')} onPress={() => setDeleting(profile)} icon={iconSource('trash-outline')} />
                          </>
                        )}
                      />
                    );
                  }) : <ListGroupItem title={<RowHint>{t('agentDesktop.partitionNone')}</RowHint>} />}
                </ListGroup>
              </SettingsSection>
            </>
          ) : null}
        </BackendGate>
      </ScrollView>

      <RenameProfileDialog
        // A new profile starts the field from its name.
        key={renaming?.id ?? ''}
        profile={renaming}
        onClose={() => setRenaming(null)}
        onRename={(profile, name) => {
          setRenaming(null);
          void run(async (client) => setProfiles(await client.renameAgentBrowserProfile(profile.id, name)));
        }}
      />
      <Dialog
        isOpen={deleting !== null}
        onClose={() => setDeleting(null)}
        title={t('agentDesktop.partitionDelete')}
        description={deleting ? t('agentDesktop.partitionDeleteConfirm', { name: deleting.name }) : undefined}
        actions={(
          <>
            <Button variant="ghost" size="sm" onPress={() => setDeleting(null)}>{t('common.cancel')}</Button>
            <Button variant="destructive" size="sm" onPress={() => {
                const profile = deleting;
                setDeleting(null);
                if (profile) void run(async (client) => setProfiles(await client.deleteAgentBrowserProfile(profile.id)));
              }}>{t('common.delete')}</Button>
          </>
        )}
      />
    </>
  );
}

function RenameProfileDialog({ profile, onClose, onRename }: {
  profile: AgentBrowserProfile | null;
  onClose: () => void;
  onRename: (profile: AgentBrowserProfile, name: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState(profile?.name ?? '');
  const [touched, setTouched] = useState(false);
  const trimmed = name.trim();
  const submit = () => {
    setTouched(true);
    if (profile && trimmed) onRename(profile, trimmed);
  };
  return (
    <Dialog
      isOpen={profile !== null}
      onClose={onClose}
      title={t('agentDesktop.partitionRename')}
      actions={(
        <>
          <Button variant="ghost" size="sm" onPress={onClose}>{t('common.cancel')}</Button>
          <Button size="sm" disabled={!trimmed || trimmed === profile?.name} onPress={submit}>{t('common.save')}</Button>
        </>
      )}
    >
      <Field label={t('agentDesktop.partitionName')} error={touched && !trimmed ? t('agentDesktop.partitionNameRequired') : undefined}>
        <Input value={name} onChangeText={setName} accessibilityLabel={t('agentDesktop.partitionName')} autoFocus returnKeyType="done" onSubmitEditing={submit} />
      </Field>
    </Dialog>
  );
}
