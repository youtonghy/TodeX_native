import * as Clipboard from 'expo-clipboard';
import { Stack } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { Button } from '@todex/beui/beui/components/button';
import { iconSource } from '../../components/icon';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { useNotify } from '../../components/notify';
import { SettingsSection } from '../../components/settings/section';
import { Text } from '../../components/text';
import { useT } from '../../i18n';
import { appVersion } from '../../platform/app-version';
import { isListed, isPaired } from '../../session/backends';
import { links } from '../../session/links';
import { useStore } from '../../session/store';
import { useBackends } from '../../session/useBackends';

const PROJECT_URL = 'https://github.com/youtonghy/TodeX_native';

/**
 * Settings → About (the desktop's `AboutPanel`): the app's version, then per
 * paired backend its version, address and data directory, then the project
 * address. The desktop shows one backend; the phone lists every one it pairs.
 */
export default function AboutScreen() {
  const t = useT();
  const notify = useNotify();
  const profiles = useBackends().profiles.filter((profile) => isPaired(profile) && isListed(profile));
  const statuses = useStore(links.statuses);
  const copy = (value: string, title = t('about.copied')) => {
    void Clipboard.setStringAsync(value).then(() => notify({ status: 'success', title }));
  };
  const row = (label: string, value: string | undefined, fallback: string) => (
    <ListGroupItem
      title={label}
      description={value || fallback}
      suffix={value ? <Button size="icon" variant="ghost" accessibilityLabel={t('about.copyAria', { label })} icon={iconSource('copy-outline')} onPress={() => copy(value)} /> : undefined}
    />
  );
  return (
    <>
      <Stack.Screen options={{ title: t('app.about') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <View className="gap-1 px-1">
          <Text className="text-lg font-semibold">{`${t('app.name')} ${appVersion() ? `v${appVersion()}` : ''}`}</Text>
          <Text size="sm" className="text-muted">{t('app.tagline')}</Text>
        </View>
        {profiles.map((profile) => {
          const version = statuses[profile.id]?.version;
          return (
            <SettingsSection key={profile.id} title={profile.name}>
              <ListGroup>
                <ListGroupItem title={t('about.backendVersion')} description={version ? `${version.name} ${version.version}` : t('about.notLoaded')} />
                {row(t('about.backendUrl'), profile.serverUrl, t('about.notConfigured'))}
                {row(t('about.dataDir'), version?.dataDir, t('about.notLoaded'))}
              </ListGroup>
            </SettingsSection>
          );
        })}
        <ListGroup>
          <ListGroupItem
            title={t('about.projectUrl')}
            description={PROJECT_URL}
            suffix={<Button size="sm" variant="secondary" onPress={() => copy(PROJECT_URL, t('about.projectUrlCopied'))}>{t('common.copy')}</Button>}
          />
        </ListGroup>
      </ScrollView>
    </>
  );
}
