import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { DshPackage, DshPluginRow, V2ApiClient } from '@todex/protocol/v2';
import { useT, type MessageKey } from '../../i18n';
import { DshPlugins, groupDshRows, isDshPluginConfigId, type DshConfirm } from '../../session/dshPlugins';
import { useStore } from '../../session/store';
import { Icon } from '../icon';
import { ListGroup } from '../list-group';
import { Notice } from '../notice';
import { useNotify } from '../notify';
import { SearchInput } from '../search-input';
import { Tag } from '../tag';
import { Button, ButtonText } from '../ui/button';
import { Switch } from '../ui/switch';
import { Text } from '../ui/text';
import { ConfirmDialog, InstallRow, LoadError, Loading, useLoadOnFocus } from './plugin-parts';
import { SettingsSection } from './section';

/*
 * DeepSeek Harness's Plugins section (the desktop's `DshPluginsPanel`): plugin
 * packages and bundles, install, the incompatible-version alert with its
 * exemption, the exemptions, and the searchable plugin rows. A known
 * plugin's settings open as their own screen.
 */

const key = (value: string): MessageKey => value as MessageKey;

export function DshPluginsView({ api, provider, scopeHint }: { api: () => V2ApiClient | null; provider: string; scopeHint: string }) {
  const t = useT();
  const notify = useNotify();
  const plugins = useMemo(() => new DshPlugins(api, notify), [api, notify]);
  const { list, loadError, toggling } = useStore(plugins.state);
  const operation = useStore(plugins.operation.state);
  const [installSource, setInstallSource] = useState('');
  const [query, setQuery] = useState('');
  const [confirm, setConfirm] = useState<DshConfirm | null>(null);
  useEffect(() => {
    const stop = plugins.operation.attach();
    return () => {
      stop();
      plugins.dispose();
    };
  }, [plugins]);
  // A settings page saved meanwhile pins the row's config.
  useLoadOnFocus(useCallback(() => { void plugins.load(); }, [plugins]));
  const groups = useMemo(() => groupDshRows(list?.rows ?? [], query), [list, query]);

  if (loadError) return <LoadError title={t('dshPlugins.readFailed')} error={loadError} onRetry={() => { void plugins.load(); }} />;
  if (!list) return <Loading label={t('dshPlugins.reading')} />;

  const running = operation?.status === 'running';
  const busy = running || Boolean(toggling);
  const refused = operation?.status === 'failed' ? operation.incompatible ?? [] : [];

  return (
    <View className="gap-5">
      <Text variant="body-2" className="text-text-secondary">{scopeHint}</Text>
      <Text variant="body-2" className="text-text-secondary">{t('dshPlugins.intro', { version: list.runtimeVersion ?? '?' })}</Text>
      {list.composeError ? <LoadError title={t('dshPlugins.composeError')} error={list.composeError} onRetry={() => { void plugins.load(); }} /> : null}
      {list.parseError ? <Notice status="warning" title={t('dshPlugins.parseError')} description={list.parseError} /> : null}

      <SettingsSection title={t('dshPlugins.packages')} hint={t('dshPlugins.packagesHint')}>
        <ListGroup>
          {list.packages.map((pkg) => (
            <PackageRow
              key={pkg.name}
              pkg={pkg}
              busy={busy}
              onToggle={(enabled) => { void plugins.toggleBundle(pkg.name, enabled); }}
              onRemove={() => setConfirm({ action: 'remove', source: pkg.name })}
            />
          ))}
        </ListGroup>
      </SettingsSection>

      <SettingsSection title={t('dshPlugins.install')} hint={t(list.pnpmAvailable ? 'dshPlugins.installHint' : 'dshPlugins.noPnpm')}>
        <ListGroup>
          <InstallRow
            label={t('dshPlugins.installSource')}
            placeholder="@scope/dsh-plugin"
            actionLabel={t('dshPlugins.installAction')}
            value={installSource}
            onChange={setInstallSource}
            isDisabled={running || !list.pnpmAvailable}
            onInstall={() => setConfirm({ action: 'install', source: installSource.trim() })}
          />
        </ListGroup>
      </SettingsSection>

      {running && operation ? <Notice status="accent" title={t(key(`dshPlugins.running.${operation.action}`), { name: operation.source })} /> : null}
      {refused.map((item) => (
        <Notice
          key={item.package}
          status="warning"
          title={t('dshPlugins.incompatibleTitle', { name: item.package, version: item.runtimeVersion })}
          description={operation?.error}
        >
          <View className="flex-row flex-wrap gap-2">
            <Button size="sm" variant="secondary" onPress={() => setConfirm({ action: 'allow-version', source: item.package, runtimeVersion: item.runtimeVersion })}>
              <ButtonText>{t('dshPlugins.allowAction')}</ButtonText>
            </Button>
            <Button size="sm" variant="ghost" onPress={() => plugins.operation.clear()}>
              <ButtonText>{t('common.close')}</ButtonText>
            </Button>
          </View>
        </Notice>
      ))}

      {list.exemptions.length ? (
        <SettingsSection title={t('dshPlugins.exemptions')} hint={t('dshPlugins.exemptionsHint')}>
          <ListGroup>
            {list.exemptions.flatMap((exemption) => exemption.runtimeVersions.map((runtimeVersion) => (
              <View key={`${exemption.package}@${runtimeVersion}`} className="flex-row items-center gap-3 px-4 py-3">
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text variant="body-2" weight="medium" className="font-mono" numberOfLines={1}>{exemption.package}</Text>
                  <Text variant="body-2" className="text-text-secondary">{t('dshPlugins.exemptionFor', { version: runtimeVersion })}</Text>
                </View>
                <Button size="sm" variant="ghost" isDisabled={running}
                  onPress={() => setConfirm({ action: 'revoke-version', source: exemption.package, runtimeVersion })}>
                  <ButtonText>{t('dshPlugins.revokeAction')}</ButtonText>
                </Button>
              </View>
            )))}
          </ListGroup>
        </SettingsSection>
      ) : null}

      <SettingsSection title={t('dshPlugins.rows', { count: list.rows.length })} hint={t('dshPlugins.rowsHint')}>
        <SearchInput value={query} onChangeText={setQuery} placeholder={t('dshPlugins.search')} />
      </SettingsSection>
      {groups.map(([label, rows]) => (
        <SettingsSection key={label} title={label}>
          <ListGroup>
            {rows.map((row, index) => (
              <RowItem
                key={row.id ?? `${row.name}-${index}`}
                row={row}
                busy={busy}
                onToggle={(id, enabled) => { void plugins.toggleRow(id, enabled); }}
                onSettings={(id) => router.push({ pathname: '/settings/cli/[provider]/plugin/[config]', params: { provider, config: id, title: id } })}
              />
            ))}
          </ListGroup>
        </SettingsSection>
      ))}
      <Text variant="body-2" className="text-text-secondary">{t('dshPlugins.applies')}</Text>

      <ConfirmDialog
        isOpen={Boolean(confirm)}
        title={confirm ? t(key(`dshPlugins.confirm.${confirm.action}.title`)) : ''}
        description={confirm ? t(key(`dshPlugins.confirm.${confirm.action}.body`), { name: confirm.source, version: 'runtimeVersion' in confirm ? confirm.runtimeVersion : '' }) : undefined}
        confirmLabel={confirm ? t(key(`dshPlugins.confirm.${confirm.action}.action`)) : ''}
        danger={confirm?.action === 'remove' || confirm?.action === 'allow-version'}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return;
          setConfirm(null);
          void plugins.startOperation(confirm).then((started) => {
            if (started && confirm.action === 'install') setInstallSource('');
          });
        }}
      />
    </View>
  );
}

function PackageRow({ pkg, busy, onToggle, onRemove }: { pkg: DshPackage; busy: boolean; onToggle: (enabled: boolean) => void; onRemove: () => void }) {
  const t = useT();
  const description = pkg.description ?? (pkg.builtin ? t('dshPlugins.builtinBundle') : undefined);
  return (
    <View className="gap-1.5 px-4 py-3">
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 flex-row items-baseline gap-1.5">
          <Text variant="body-2" weight="medium" className="shrink font-mono" numberOfLines={1}>{pkg.name}</Text>
          {pkg.version ? <Text variant="caption-1" className="text-text-secondary">{pkg.version}</Text> : null}
        </View>
        <Switch
          value={pkg.selected}
          disabled={pkg.builtin || !pkg.bundle || busy}
          accessibilityLabel={t('dshPlugins.enable', { name: pkg.name })}
          onValueChange={onToggle}
        />
      </View>
      {description ? <Text variant="body-2" className="text-text-secondary">{description}</Text> : null}
      <View className="flex-row flex-wrap items-center gap-1.5">
        {pkg.builtin ? <Tag>{t('dshPlugins.builtin')}</Tag> : null}
        {!pkg.builtin && !pkg.bundle ? <Tag tone="warning">{t('dshPlugins.notBundle')}</Tag> : null}
        <View className="flex-1" />
        {pkg.builtin ? null : (
          <Button size="icon" variant="ghost" accessibilityLabel={t('dshPlugins.removeOf', { name: pkg.name })} isDisabled={busy} onPress={onRemove}>
            <Icon name="trash-outline" size={18} className="text-text-secondary" />
          </Button>
        )}
      </View>
    </View>
  );
}

function RowItem({ row, busy, onToggle, onSettings }: {
  row: DshPluginRow;
  busy: boolean;
  onToggle: (id: string, enabled: boolean) => void;
  onSettings: (id: string) => void;
}) {
  const t = useT();
  const label = row.id ?? row.name;
  const { id } = row;
  const configId = row.configurable && isDshPluginConfigId(id) ? id : undefined;
  const tags = row.locked || row.overridden || row.state.kind === 'conditional';
  return (
    <View className="gap-1.5 px-4 py-3">
      <View className="flex-row items-center gap-3">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text variant="body-2" weight="medium" className="font-mono" numberOfLines={1}>{label}</Text>
          <Text variant="caption-1" className="font-mono text-text-secondary" numberOfLines={1}>{row.name}</Text>
        </View>
        {configId ? (
          <Button size="icon" variant="ghost" accessibilityLabel={t('dshPlugins.settingsOf', { name: label })} onPress={() => onSettings(configId)}>
            <Icon name="settings-outline" size={18} className="text-text-secondary" />
          </Button>
        ) : null}
        <Switch
          value={row.state.kind === 'enabled'}
          disabled={!row.toggleable || busy || id === undefined}
          accessibilityLabel={t('dshPlugins.enable', { name: label })}
          onValueChange={(enabled) => { if (id !== undefined) onToggle(id, enabled); }}
        />
      </View>
      {tags ? (
        <View className="flex-row flex-wrap items-center gap-1.5">
          {row.locked ? <Tag tone="accent">{t('dshPlugins.locked')}</Tag> : null}
          {row.overridden ? <Tag tone="warning">{t('dshPlugins.overridden')}</Tag> : null}
          {row.state.kind === 'conditional' ? <Tag>{t('dshPlugins.conditional')}</Tag> : null}
        </View>
      ) : null}
      {row.state.kind === 'conditional' ? <Text variant="caption-1" className="font-mono text-text-secondary" numberOfLines={2}>{row.state.expression}</Text> : null}
    </View>
  );
}
