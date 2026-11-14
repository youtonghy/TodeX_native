import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { PiPackage, PiPackageOperation, V2ApiClient } from '@todex/protocol/v2';
import { useT, type MessageKey } from '../../i18n';
import { PiPlugins, knownPiPlugin, piPackageName, piPackagesByCategory, type PiRpcSupport } from '../../session/piPlugins';
import { useStore } from '../../session/store';
import { Icon } from '../icon';
import { ListGroup, ListGroupItem } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { Tag, type TagTone } from '../tag';
import { Button } from '../ui/button';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';
import { ConfirmDialog, InstallRow, LoadError, Loading, useLoadOnFocus } from './plugin-parts';
import { SettingsSection } from './section';

/*
 * Pi's Plugins section (the desktop's `PiPluginsPanel`): packages grouped by
 * category, built-in extensions, and install / remove. A known extension's
 * settings open as their own screen.
 */

const key = (value: string): MessageKey => value as MessageKey;

const RPC_TONE: Record<PiRpcSupport, TagTone> = { full: 'success', partial: 'warning', terminal: 'default', unknown: 'default' };

export function PiPluginsView({ api, provider }: { api: () => V2ApiClient | null; provider: string }) {
  const t = useT();
  const notify = useNotify();
  const plugins = useMemo(() => new PiPlugins(api, notify), [api, notify]);
  const { list, loadError, toggling } = useStore(plugins.state);
  const operation = useStore(plugins.operation.state);
  const [installSource, setInstallSource] = useState('');
  const [confirm, setConfirm] = useState<{ action: PiPackageOperation['action']; source: string } | null>(null);
  useEffect(() => {
    const stop = plugins.operation.attach();
    return () => {
      stop();
      plugins.dispose();
    };
  }, [plugins]);
  // The MCP page can switch `builtin:mcp` meanwhile.
  useLoadOnFocus(useCallback(() => { void plugins.load(); }, [plugins]));

  if (loadError) return <LoadError title={t('piPlugins.readFailed')} error={loadError} onRetry={() => { void plugins.load(); }} />;
  if (!list) return <Loading label={t('piPlugins.reading')} />;

  const running = operation?.status === 'running';
  const busy = running || Boolean(toggling);

  return (
    <View className="gap-5">
      <Text variant="body-2" className="text-text-secondary">{t('piPlugins.intro', { count: list.packages.length })}</Text>
      {list.parseError ? <Notice status="warning" title={t('piPlugins.parseError')} description={list.parseError} /> : null}
      {list.listError ? <Notice title={t('piPlugins.listError')} description={list.listError} /> : null}
      {running && operation ? (
        <Notice status="accent" title={t(operation.action === 'install' ? 'piPlugins.installing' : 'piPlugins.removing', { name: operation.source })} />
      ) : null}
      {list.packages.length === 0 ? <Text variant="body-2" className="text-text-secondary">{t('piPlugins.empty')}</Text> : null}
      {piPackagesByCategory(list.packages).map(([category, packages]) => (
        <SettingsSection key={category} title={t(key(`piPlugins.category.${category}`))}>
          <ListGroup>
            {packages.map((pkg) => (
              <PackageRow
                key={pkg.source}
                pkg={pkg}
                busy={busy}
                onToggle={(enabled) => { void plugins.toggle({ source: pkg.source }, enabled); }}
                onRemove={() => setConfirm({ action: 'remove', source: pkg.source })}
                onSettings={(config, title) => router.push({ pathname: '/settings/cli/[provider]/plugin/[config]', params: { provider, config, title } })}
              />
            ))}
          </ListGroup>
        </SettingsSection>
      ))}
      <SettingsSection title={t('piPlugins.builtins')} hint={t('piPlugins.builtinsHint')}>
        <ListGroup>
          {list.builtins.map((builtin) => (
            <ListGroupItem
              key={builtin.id}
              title={t(key(`piPlugins.builtin.${builtin.id}`))}
              description={<Text variant="caption-1" className="font-mono text-text-secondary">builtin:{builtin.id}</Text>}
              suffix={(
                <Switch
                  value={builtin.enabled}
                  disabled={busy}
                  accessibilityLabel={t('piPlugins.enable', { name: builtin.id })}
                  onValueChange={(enabled) => { void plugins.toggle({ builtin: builtin.id }, enabled); }}
                />
              )}
            />
          ))}
        </ListGroup>
      </SettingsSection>
      <SettingsSection title={t('piPlugins.install')} hint={t('piPlugins.installHint')}>
        <ListGroup>
          <InstallRow
            label={t('piPlugins.installSource')}
            placeholder="npm:pi-example"
            actionLabel={t('piPlugins.installAction')}
            value={installSource}
            onChange={setInstallSource}
            isDisabled={running}
            onInstall={() => setConfirm({ action: 'install', source: installSource.trim() })}
          />
        </ListGroup>
      </SettingsSection>
      <ConfirmDialog
        isOpen={Boolean(confirm)}
        title={t(confirm?.action === 'remove' ? 'piPlugins.removeTitle' : 'piPlugins.installTitle')}
        description={confirm ? t(confirm.action === 'remove' ? 'piPlugins.removeBody' : 'piPlugins.installBody', { name: confirm.source }) : undefined}
        confirmLabel={t(confirm?.action === 'remove' ? 'piPlugins.removeAction' : 'piPlugins.installAction')}
        danger={confirm?.action === 'remove'}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          setConfirm(null);
          void plugins.startOperation(confirm.action, confirm.source).then((started) => {
            if (started && confirm.action === 'install') setInstallSource('');
          });
        }}
      />
    </View>
  );
}

function PackageRow({ pkg, busy, onToggle, onRemove, onSettings }: {
  pkg: PiPackage;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onRemove: () => void;
  onSettings: (config: string, title: string) => void;
}) {
  const t = useT();
  const known = knownPiPlugin(pkg);
  const name = piPackageName(pkg) ?? pkg.source;
  const summary = known ? t(key(`piPlugins.summary.${known.slug}`)) : pkg.description;
  const rpc = known?.rpc ?? 'unknown';
  const config = known?.config;
  return (
    <View className="gap-1.5 px-4 py-3">
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
          <Text variant="body-2" weight="medium" className="shrink font-mono" numberOfLines={1}>{name}</Text>
          {pkg.version ? <Text variant="caption-1" className="text-text-secondary">{pkg.version}</Text> : null}
        </View>
        <Switch
          value={pkg.state !== 'disabled'}
          disabled={pkg.state === 'filtered' || busy}
          accessibilityLabel={t('piPlugins.enable', { name })}
          onValueChange={onToggle}
        />
      </View>
      {summary ? <Text variant="body-2" className="text-text-secondary">{summary}</Text> : null}
      <View className="flex-row flex-wrap items-center gap-1.5">
        <Tag tone={RPC_TONE[rpc]}>{t(key(`piPlugins.rpc.${rpc}`))}</Tag>
        {pkg.state === 'filtered' ? <Tag tone="accent">{t('piPlugins.filtered')}</Tag> : null}
        {!pkg.installedPath ? <Tag tone="warning">{t('piPlugins.notInstalled')}</Tag> : null}
        <View className="flex-1" />
        {config ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('piPlugins.settingsOf', { name })} onPress={() => onSettings(config, name)}>
            <Icon name="settings-outline" size={18} className="text-text-secondary" />
          </Button>
        ) : null}
        <Button size="icon" variant="ghost" accessibilityLabel={t('piPlugins.removeOf', { name })} isDisabled={busy} onPress={onRemove}>
          <Icon name="trash-outline" size={18} className="text-text-secondary" />
        </Button>
      </View>
    </View>
  );
}
