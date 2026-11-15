import type { AgentBrowserProfile, AgentBrowserProfiles } from '@todex/protocol/agentDesktop';
import type { V2ApiClient } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ScrollView } from 'react-native';
import { Dialog } from '../../../components/dialog';
import { Field } from '../../../components/field';
import { Icon } from '../../../components/icon';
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
import { Button, ButtonText } from '../../../components/ui/button';
import { Input, InputField } from '../../../components/ui/input';
import { useT } from '../../../i18n';
import { percent, profileUsers, workspaceProfileKey, type ProfileWorkspace } from '../../../session/agentDesktopSettings';
import { NONE_WORKSPACE_ID, orderedWorkspaces } from '../../../session/conversations';
import { useBackendConversations } from '../../../session/useConversations';

const EMPTY_PROFILES: AgentBrowserProfiles = { profiles: [], workspaces: {} };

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

  useEffect(() => {
    const client = open ? api() : null;
    if (!client) return;
    let alive = true;
    client.getAgentBrowserProfiles().then(
      (next) => { if (alive) setProfiles(next); },
      // Older backends have no profiles route; the Chromium section says so.
      () => undefined,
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
  const progress = percent(chromium?.progress);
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
                  <ListGroupItem
                    prefix={<Icon name="globe-outline" size={20} className="text-muted-foreground" />}
                    title="Chromium"
                    description={chromium.installed
                      ? t('agentBrowser.chromiumVersion', { version: chromium.version })
                      : chromium.downloading
                        ? t('agentBrowser.chromiumDownloading', { progress })
                        : t('agentBrowser.chromiumMissing')}
                    suffix={chromium.installed ? (
                      <Tag tone="success">{t('agentDesktop.statusReady')}</Tag>
                    ) : chromium.downloading ? (
                      <ProgressRing value={progress / 100} size={24} accessibilityLabel={t('agentBrowser.chromiumDownloading', { progress })} />
                    ) : (
                      <Button size="sm" variant="secondary" isDisabled={state.saving} onPress={() => { void save((client) => client.installAgentBrowser()); }}>
                        <ButtonText>{t('agentBrowser.install')}</ButtonText>
                      </Button>
                    )}
                  />
                  {chromium.error ? <ListGroupItem title={<RowHint tone="danger">{chromium.error}</RowHint>} /> : null}
                  {status.reason && chromium.installed ? <ListGroupItem title={<RowHint>{status.reason}</RowHint>} /> : null}
                </ListGroup>
              </SettingsSection>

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
                          prefix={<Icon name="folder-outline" size={20} className="text-muted-foreground" />}
                          title={workspace.name || workspace.path}
                          description={workspace.path && workspace.path !== workspace.name ? workspace.path : undefined}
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
                hint={t('agentBrowser.profilesHint')}
                action={(
                  <Button
                    size="sm"
                    variant="ghost"
                    isDisabled={busy}
                    onPress={() => {
                      void run(async (client) => {
                        await client.createAgentBrowserProfile(t('agentDesktop.partitionDefaultName', { n: profiles.profiles.length + 1 }));
                        setProfiles(await client.getAgentBrowserProfiles());
                      });
                    }}
                  >
                    <Icon name="add" size={16} className="text-foreground" />
                    <ButtonText>{t('agentDesktop.partitionNew')}</ButtonText>
                  </Button>
                )}
              >
                <ListGroup>
                  {profiles.profiles.length ? profiles.profiles.map((profile) => {
                    const used = profileUsers(profiles, profile.id, workspaces);
                    return (
                      <ListGroupItem
                        key={profile.id}
                        prefix={<Icon name="person-outline" size={20} className="text-muted-foreground" />}
                        title={profile.name}
                        description={used.length ? used.join(', ') : t('agentDesktop.partitionUnused')}
                        suffix={(
                          <>
                            <Button size="icon" variant="ghost" isDisabled={busy} accessibilityLabel={t('agentDesktop.partitionRename')} onPress={() => setRenaming(profile)}>
                              <Icon name="create-outline" size={18} className="text-foreground" />
                            </Button>
                            <Button size="icon" variant="ghost" isDisabled={busy} accessibilityLabel={t('agentDesktop.partitionDelete')} onPress={() => setDeleting(profile)}>
                              <Icon name="trash-outline" size={18} className="text-destructive" />
                            </Button>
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
            <Button variant="ghost" size="sm" onPress={() => setDeleting(null)}><ButtonText>{t('common.cancel')}</ButtonText></Button>
            <Button
              variant="destructive"
              size="sm"
              onPress={() => {
                const profile = deleting;
                setDeleting(null);
                if (profile) void run(async (client) => setProfiles(await client.deleteAgentBrowserProfile(profile.id)));
              }}
            >
              <ButtonText>{t('common.delete')}</ButtonText>
            </Button>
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
          <Button variant="ghost" size="sm" onPress={onClose}><ButtonText>{t('common.cancel')}</ButtonText></Button>
          <Button size="sm" isDisabled={!trimmed || trimmed === profile?.name} onPress={submit}><ButtonText>{t('common.save')}</ButtonText></Button>
        </>
      )}
    >
      <Field label={t('agentDesktop.partitionName')} error={touched && !trimmed ? t('agentDesktop.partitionNameRequired') : undefined}>
        <Input>
          <InputField
            value={name}
            onChangeText={setName}
            accessibilityLabel={t('agentDesktop.partitionName')}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={submit}
          />
        </Input>
      </Field>
    </Dialog>
  );
}
