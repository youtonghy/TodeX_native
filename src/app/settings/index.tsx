import { Stack, router, type Href } from 'expo-router';
import type { ComponentProps } from 'react';
import { ScrollView, View } from 'react-native';
import { Icon } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { NotificationSettings } from '../../components/notifications/notification-settings';
import { SettingsSection } from '../../components/settings/section';
import { SelectMenu } from '../../components/settings/select-menu';
import { Text } from '../../components/ui/text';
import { useT, type MessageKey } from '../../i18n';
import { appVersion } from '../../platform/app-version';
import { backendLabelColor, isPaired, type BackendProfile } from '../../session/backends';
import {
  TERMINAL_FONT_SIZE_MAX,
  TERMINAL_FONT_SIZE_MIN,
  preferences,
  useLanguagePreference,
  useTerminalFontSize,
  type LanguagePreference,
} from '../../session/preferences';
import { useBackends } from '../../session/useBackends';
import { useLinkStatus } from '../../session/useLinks';

type IconName = ComponentProps<typeof Icon>['name'];

const FONT_SIZES = Array.from({ length: TERMINAL_FONT_SIZE_MAX - TERMINAL_FONT_SIZE_MIN + 1 }, (_, index) => String(TERMINAL_FONT_SIZE_MIN + index));

/** A row that opens another settings page. */
function EntryRow({ icon, title, description, href }: { icon: IconName; title: string; description?: string; href: Href }) {
  return (
    <ListGroupItem
      onPress={() => router.push(href)}
      prefix={<Icon name={icon} size={20} className="text-muted-foreground" />}
      title={title}
      description={description}
      suffix={<Icon name="chevron-forward" size={16} className="text-muted-foreground" />}
    />
  );
}

function BackendVersionRow({ profile }: { profile: BackendProfile }) {
  const t = useT();
  const status = useLinkStatus(profile.id);
  return (
    <ListGroupItem
      prefix={<View className="size-3 rounded-full" style={{ backgroundColor: backendLabelColor(profile) }} />}
      title={profile.name}
      description={profile.serverUrl}
      suffix={<Text size="sm" className="text-muted-foreground" selectable>{status.version?.version || t('about.notLoaded')}</Text>}
    />
  );
}

/**
 * The app's settings (the desktop's `SettingsPanel`, grouped the same way):
 * per-device preferences, the backend connections, the agent pages that act
 * on a backend, and versions.
 */
export default function SettingsScreen() {
  const t = useT();
  const language = useLanguagePreference();
  const fontSize = useTerminalFontSize();
  const { profiles } = useBackends();
  const languages: { id: LanguagePreference; label: string }[] = [
    { id: 'system', label: t('common.language.auto') },
    { id: 'en', label: 'English' },
    { id: 'zh-CN', label: '简体中文' },
  ];
  const agents: { icon: IconName; title: MessageKey; description: MessageKey; href: Href }[] = [
    { icon: 'terminal-outline', title: 'app.cliManager', description: 'settingsPage.cliHint', href: '/settings/cli' },
    { icon: 'key-outline', title: 'cliPage.tabAccounts', description: 'settingsPage.accountsHint', href: '/settings/accounts' },
    { icon: 'sparkles-outline', title: 'smart.title', description: 'settingsPage.smartWorkModeHint', href: '/settings/smart-work-mode' },
    { icon: 'shield-checkmark-outline', title: 'settingsPage.agentSsh', description: 'settingsPage.agentSshHint', href: '/settings/agent-ssh' },
    { icon: 'desktop-outline', title: 'agentDesktop.title', description: 'settingsPage.agentDesktopHint', href: '/settings/agent-desktop' },
  ];
  return (
    <>
      <Stack.Screen options={{ title: t('app.settings') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <SettingsSection title={t('settings.general')}>
          <ListGroup>
            <ListGroupItem
              title={t('common.language')}
              description={t('settingsPage.languageHint')}
              suffix={<SelectMenu label={t('common.language')} value={language} options={languages} onChange={(next) => preferences.setLanguage(next)} />}
            />
            <ListGroupItem
              title={t('settingsPage.terminalFontSize')}
              suffix={(
                <SelectMenu
                  label={t('settingsPage.terminalFontSize')}
                  value={String(fontSize)}
                  options={FONT_SIZES.map((size) => ({ id: size, label: size }))}
                  onChange={(next) => preferences.setTerminalFontSize(Number(next))}
                />
              )}
            />
          </ListGroup>
        </SettingsSection>

        <NotificationSettings />

        <SettingsSection title={t('settings.groupConnections')}>
          <ListGroup>
            <EntryRow icon="server-outline" title={t('settings.backendConnections')} description={t('settings.backendListHint')} href="/backends" />
            <EntryRow icon="people-outline" title={t('mesh.title')} description={t('mesh.emptyHint')} href="/settings/mesh" />
          </ListGroup>
        </SettingsSection>

        <SettingsSection title={t('settings.groupAgents')}>
          <ListGroup>
            {agents.map((item) => (
              <EntryRow key={item.title} icon={item.icon} title={t(item.title)} description={t(item.description)} href={item.href} />
            ))}
          </ListGroup>
        </SettingsSection>

        <SettingsSection title={t('app.about')}>
          <ListGroup>
            <ListGroupItem title={t('settingsPage.appVersion')} suffix={<Text size="sm" className="text-muted-foreground" selectable>{appVersion() || t('about.notLoaded')}</Text>} />
          </ListGroup>
        </SettingsSection>
        {profiles.some(isPaired) ? (
          <SettingsSection title={t('about.backendVersion')}>
            <ListGroup>
              {profiles.filter(isPaired).map((profile) => <BackendVersionRow key={profile.id} profile={profile} />)}
            </ListGroup>
          </SettingsSection>
        ) : null}
      </ScrollView>
    </>
  );
}
