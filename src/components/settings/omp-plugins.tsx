import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { OmpPluginOperation, V2ApiClient } from '@todex/protocol/v2';
import { useT } from '../../i18n';
import { OMP_RUNNING, OmpPlugins } from '../../session/ompPlugins';
import { useStore } from '../../session/store';
import { Icon } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Tag } from '../tag';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';
import { ConfirmDialog, InstallRow, LoadError, Loading } from './plugin-parts';
import { SettingsSection } from './section';

/** omp's user-scope plugins (the desktop's `OmpPluginsTab`). */
export function OmpPluginsView({ api }: { api: () => V2ApiClient | null }) {
  const t = useT();
  const notify = useNotify();
  const plugins = useMemo(() => new OmpPlugins(api, notify), [api, notify]);
  const { list, loadError, toggling } = useStore(plugins.state);
  const operation = useStore(plugins.operation.state);
  const [installSpec, setInstallSpec] = useState('');
  const [confirm, setConfirm] = useState<{ action: OmpPluginOperation['action']; spec: string } | null>(null);
  useEffect(() => {
    const stop = plugins.operation.attach();
    void plugins.load();
    return () => {
      stop();
      plugins.dispose();
    };
  }, [plugins]);

  if (loadError) return <LoadError title={t('ompPlugins.readFailed')} error={loadError} onRetry={() => { void plugins.load(); }} />;
  if (!list) return <Loading label={t('ompPlugins.reading')} />;

  const running = operation?.status === 'running';
  const busy = running || Boolean(toggling);
  return (
    <View className="gap-5">
      <Text variant="body-2" className="text-text-secondary">{t('ompPlugins.intro', { count: list.plugins.length })}</Text>
      {list.error ? <Notice status="warning" title={t('ompPlugins.listError')} description={list.error} /> : null}
      {running && operation ? <Notice status="accent" title={t(OMP_RUNNING[operation.action], { name: operation.spec })} /> : null}
      {list.plugins.length === 0 && !list.error ? <Text variant="body-2" className="text-text-secondary">{t('ompPlugins.empty')}</Text> : null}
      {list.plugins.length > 0 ? (
        <SettingsSection title={t('ompPlugins.installedGroup')}>
          <ListGroup>
            {list.plugins.map((plugin) => (
              <View key={plugin.name} className="gap-1.5 px-4 py-3">
                <View className="flex-row items-center gap-3">
                  <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
                    <Text variant="body-2" weight="medium" className="shrink font-mono" numberOfLines={1}>{plugin.name}</Text>
                    {plugin.version ? <Text variant="caption-1" className="text-text-secondary">{plugin.version}</Text> : null}
                  </View>
                  <Switch
                    value={plugin.enabled}
                    disabled={busy}
                    accessibilityLabel={t('ompPlugins.enable', { name: plugin.name })}
                    onValueChange={(enabled) => { void plugins.toggle(plugin, enabled); }}
                  />
                </View>
                {plugin.description ? <Text variant="body-2" className="text-text-secondary">{plugin.description}</Text> : null}
                <View className="flex-row flex-wrap items-center gap-1.5">
                  {plugin.features.length > 0 ? (
                    <Tag>{t('ompPlugins.features', { count: (plugin.enabledFeatures ?? plugin.features).length, total: plugin.features.length })}</Tag>
                  ) : null}
                  <View className="flex-1" />
                  <Button size="icon" variant="ghost" accessibilityLabel={t('ompPlugins.upgradeOf', { name: plugin.name })} isDisabled={busy}
                    onPress={() => { void plugins.start('upgrade', plugin.name); }}>
                    <Icon name="arrow-up-circle-outline" size={18} className="text-text-secondary" />
                  </Button>
                  <Button size="icon" variant="ghost" accessibilityLabel={t('ompPlugins.uninstallOf', { name: plugin.name })} isDisabled={busy}
                    onPress={() => setConfirm({ action: 'uninstall', spec: plugin.name })}>
                    <Icon name="trash-outline" size={18} className="text-text-secondary" />
                  </Button>
                </View>
              </View>
            ))}
          </ListGroup>
        </SettingsSection>
      ) : null}
      {list.marketplace.length > 0 ? (
        <SettingsSection title={t('ompPlugins.marketplace')} hint={t('ompPlugins.marketplaceHint')}>
          <ListGroup>
            {list.marketplace.map((plugin) => (
              <ListGroupItem
                key={`${plugin.scope}:${plugin.id}`}
                title={<Text variant="body-2" weight="medium" className="font-mono" numberOfLines={1}>{plugin.id}</Text>}
                description={plugin.version}
                suffix={<Tag>{plugin.scope}</Tag>}
              />
            ))}
          </ListGroup>
        </SettingsSection>
      ) : null}
      <SettingsSection title={t('ompPlugins.install')} hint={t('ompPlugins.installHint')}>
        <ListGroup>
          <InstallRow
            label={t('ompPlugins.installSpec')}
            placeholder="@scope/omp-plugin"
            actionLabel={t('ompPlugins.installAction')}
            value={installSpec}
            onChange={setInstallSpec}
            isDisabled={running}
            onInstall={() => setConfirm({ action: 'install', spec: installSpec.trim() })}
          />
        </ListGroup>
      </SettingsSection>
      <ConfirmDialog
        isOpen={Boolean(confirm)}
        title={t(confirm?.action === 'uninstall' ? 'ompPlugins.uninstallTitle' : 'ompPlugins.installTitle')}
        description={confirm ? t(confirm.action === 'uninstall' ? 'ompPlugins.uninstallBody' : 'ompPlugins.installBody', { name: confirm.spec }) : undefined}
        confirmLabel={t(confirm?.action === 'uninstall' ? 'ompPlugins.uninstallAction' : 'ompPlugins.installAction')}
        danger={confirm?.action === 'uninstall'}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          setConfirm(null);
          void plugins.start(confirm.action, confirm.spec).then((started) => {
            if (started && confirm.action === 'install') setInstallSpec('');
          });
        }}
      />
    </View>
  );
}
