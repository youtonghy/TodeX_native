import { Stack, router } from 'expo-router';
import { ScrollView } from 'react-native';
import { Icon } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import {
  RowHint,
  SettingsStatus,
  SummaryTag,
  useAgentDesktopSettings,
} from '../../../components/settings/agent-desktop-parts';
import { BackendGate, BackendScopeRow, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { SettingsSection } from '../../../components/settings/section';
import { useT } from '../../../i18n';
import { browserSummary, cameraSummary, computerSummary } from '../../../session/agentDesktopSettings';
import { Switch } from '@todex/beui/beui/components/switch';

/**
 * Agent desktop tools on the picked backend (the desktop's
 * `AgentDesktopSettings` overview): the master switch and one entry per tool.
 * The agent browser, Computer Use and the camera all run on the backend's computer, so
 * everything here is backend state; the tool pages belong to this backend.
 */
export default function AgentDesktopScreen() {
  const backend = usePanelBackend();
  return <AgentDesktopOverview key={backend.profile?.id} backend={backend} />;
}

function AgentDesktopOverview({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const state = useAgentDesktopSettings(backend);
  const { settings, saving, save } = state;
  const enabled = settings?.enabled === true;
  const browser = settings && enabled ? browserSummary(settings) : null;
  const computer = settings && enabled ? computerSummary(settings) : null;
  const camera = settings && enabled ? cameraSummary(settings) : null;
  const chevron = <Icon name="chevron-forward" size={16} className="text-muted" />;

  return (
    <>
      <Stack.Screen options={{ title: t('agentDesktop.title') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          <SettingsStatus state={state} />
          {settings !== null ? (
            <>
              <ListGroup>
                <ListGroupItem
                  title={t('agentDesktop.enable')}
                  description={<RowHint>{t('agentDesktop.enableHint')}</RowHint>}
                  suffix={(
                    <Switch accessibilityLabel={t('agentDesktop.enable')} checked={enabled} disabled={settings === undefined || saving} onCheckedChange={() => { void save((api) => api.setAgentDesktopEnabled(!enabled)); }} />
                  )}
                />
              </ListGroup>
              <SettingsSection>
                <ListGroup>
                  <ListGroupItem
                    prefix={<Icon name="globe-outline" size={20} className="text-muted" />}
                    title={t('agentBrowser.title')}
                    description={t('agentDesktop.browserEntry')}
                    suffix={<>{browser ? <SummaryTag summary={browser} /> : null}{chevron}</>}
                    disabled={!enabled}
                    onPress={() => router.push('/settings/agent-desktop/browser')}
                  />
                  <ListGroupItem
                    prefix={<Icon name="desktop-outline" size={20} className="text-muted" />}
                    title={t('computerSettings.title')}
                    description={t('agentDesktop.computerEntry')}
                    suffix={<>{computer ? <SummaryTag summary={computer} /> : null}{chevron}</>}
                    disabled={!enabled}
                    onPress={() => router.push('/settings/agent-desktop/computer')}
                  />
                  <ListGroupItem
                    prefix={<Icon name="camera-outline" size={20} className="text-muted" />}
                    title={t('cameraSettings.title')}
                    description={t('agentDesktop.cameraEntry')}
                    suffix={<>{camera ? <SummaryTag summary={camera} /> : null}{chevron}</>}
                    disabled={!enabled}
                    onPress={() => router.push('/settings/agent-desktop/camera')}
                  />
                </ListGroup>
              </SettingsSection>
            </>
          ) : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}
