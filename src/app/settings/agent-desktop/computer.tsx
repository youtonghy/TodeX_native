import type { AgentComputerEngine, AgentComputerPermission, AgentDesktopEngineStatus } from '@todex/protocol/agentDesktop';
import { Stack } from 'expo-router';
import type { ComponentProps } from 'react';
import { ScrollView, View } from 'react-native';
import { Icon } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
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
import { Switch } from '../../../components/ui/switch';
import { useT } from '../../../i18n';
import { percent } from '../../../session/agentDesktopSettings';

type IconName = ComponentProps<typeof Icon>['name'];

const ENGINE_LABELS = { native: 'computerSettings.engineNative', agentDesktop: 'computerSettings.engineAgentDesktop' } as const;

/**
 * Computer Use's page for the picked backend (the desktop's
 * `ComputerUseSettings`): it controls the computer the backend runs on, so
 * the switch, the engine, the host's system permissions and why it may be
 * unavailable all come from the backend; where its live view shows is this
 * device's. Permission requests open their prompts on the host, not here.
 */
export default function ComputerUseSettingsScreen() {
  const backend = usePanelBackend();
  return <ComputerUseSettings key={backend.profile?.id} backend={backend} />;
}

function ComputerUseSettings({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const state = useAgentDesktopSettings(backend);
  const { settings, saving, save } = state;
  useLeaveWhenOff(settings);
  const status = settings?.computer;
  const missing = status ? !status.permissions.screen || !status.permissions.accessibility : false;
  const requestPermission = (permission: AgentComputerPermission) => { void save((api) => api.requestComputerPermissions(permission)); };
  const permissions: { key: AgentComputerPermission; icon: IconName; title: string; description: string; granted: boolean }[] = status ? [
    { key: 'screen', icon: 'scan-outline', title: t('computerSettings.screen'), description: t('computerSettings.screenWhy'), granted: status.permissions.screen },
    { key: 'accessibility', icon: 'hand-left-outline', title: t('computerSettings.accessibility'), description: t('computerSettings.axWhy'), granted: status.permissions.accessibility },
  ] : [];

  return (
    <>
      <Stack.Screen options={{ title: t('computerSettings.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <BackendGate backend={backend}>
          <SettingsStatus state={state} />
          {settings && !status ? <Notice status="warning" description={t('computerSettings.legacyBackend')} /> : null}
          {settings && status ? (
            <>
              <ListGroup>
                <ListGroupItem
                  prefix={<Icon name="desktop-outline" size={20} className="text-muted-foreground" />}
                  title={t('computerSettings.enable', { host: status.host })}
                  description={<RowHint>{t('computerSettings.enableHint')}</RowHint>}
                  suffix={(
                    <Switch
                      accessibilityLabel={t('computerSettings.enable', { host: status.host })}
                      value={settings.computerEnabled}
                      isDisabled={saving || !status.supported}
                      onToggle={() => { void save((api) => api.setAgentComputerEnabled(!settings.computerEnabled)); }}
                    />
                  )}
                />
                {status.reason && !(missing && status.supported) ? <ListGroupItem title={<RowHint>{status.reason}</RowHint>} /> : null}
              </ListGroup>

              {status.supported ? (
                <ListGroup>
                  <LiveViewPlacementRow tool="computer" />
                </ListGroup>
              ) : null}

              {/* Absent from backends with only the built-in engine. */}
              {settings.computerEngine && settings.computerEngines && status.supported ? (
                <ListGroup>
                  <ListGroupItem
                    title={t('computerSettings.engine')}
                    description={<RowHint>{t('computerSettings.engineHint', { host: status.host })}</RowHint>}
                    suffix={(
                      <SelectMenu<AgentComputerEngine>
                        label={t('computerSettings.engine')}
                        value={settings.computerEngine}
                        isDisabled={saving || !settings.computerEnabled}
                        options={(['native', 'agentDesktop'] as const).map((id) => ({ id, label: t(ENGINE_LABELS[id]) }))}
                        onChange={(engine) => { if (engine !== settings.computerEngine) void save((api) => api.setAgentComputerEngine(engine)); }}
                      />
                    )}
                  />
                  {settings.computerEngine === 'agentDesktop' ? (
                    <AgentDesktopEngineRow
                      engine={settings.computerEngines.agentDesktop}
                      saving={saving}
                      // Picking agent-desktop again retries its install.
                      onRetry={() => { void save((api) => api.setAgentComputerEngine('agentDesktop')); }}
                    />
                  ) : null}
                </ListGroup>
              ) : null}

              {status.supported ? (
                <SettingsSection
                  title={t('computerSettings.permissions')}
                  hint={missing
                    ? t(status.platform === 'macos' ? 'computerSettings.grantHintMac' : 'computerSettings.grantHint', { host: status.host })
                    : t('computerSettings.permissionsHint', { host: status.host })}
                >
                  <ListGroup>
                    {permissions.map((permission) => (
                      <ListGroupItem
                        key={permission.key}
                        prefix={<Icon name={permission.icon} size={20} className="text-muted-foreground" />}
                        title={permission.title}
                        description={permission.description}
                        suffix={permission.granted ? (
                          <Tag tone="success">{t('computerSettings.granted')}</Tag>
                        ) : (
                          <View className="items-end gap-1.5">
                            {status.permissionRequest === permission.key
                              ? <Tag>{t('computerSettings.waiting')}</Tag>
                              : <Tag tone="warning">{t('computerSettings.notGranted')}</Tag>}
                            <Button size="sm" variant="secondary" isDisabled={saving} onPress={() => requestPermission(permission.key)}>
                              <ButtonText>{t('computerSettings.grant')}</ButtonText>
                            </Button>
                          </View>
                        )}
                      />
                    ))}
                    {status.platform === 'macos' ? <ListGroupItem title={<RowHint>{t('computerSettings.screenRestartHint', { host: status.host })}</RowHint>} /> : null}
                  </ListGroup>
                </SettingsSection>
              ) : null}
            </>
          ) : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}

/** The agent-desktop install on the backend's computer. */
function AgentDesktopEngineRow({ engine, saving, onRetry }: { engine: AgentDesktopEngineStatus; saving: boolean; onRetry: () => void }) {
  const t = useT();
  const failed = !engine.installed && !engine.downloading && Boolean(engine.error);
  return (
    <>
      <ListGroupItem
        title={t('computerSettings.engineAgentDesktop')}
        description={<RowHint>{t('computerSettings.engineAgentDesktopHint', { version: engine.version })}</RowHint>}
        suffix={engine.installed ? (
          <Tag tone="success">{t('computerSettings.engineReady')}</Tag>
        ) : engine.downloading ? (
          <Tag>{t('computerSettings.engineDownloading', { percent: percent(engine.progress) })}</Tag>
        ) : (
          <View className="items-end gap-1.5">
            <Tag tone={failed ? 'danger' : 'warning'}>{t(failed ? 'computerSettings.engineFailed' : 'computerSettings.engineMissing')}</Tag>
            <Button size="sm" variant="secondary" isDisabled={saving} onPress={onRetry}><ButtonText>{t('computerSettings.engineRetry')}</ButtonText></Button>
          </View>
        )}
      />
      {failed && engine.error ? <ListGroupItem title={<RowHint tone="danger">{engine.error}</RowHint>} /> : null}
    </>
  );
}
