import type { CliVersionInfo, CliVersionStatus, ProviderDescriptor } from '@todex/protocol/v2';
import { Stack, router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { ProviderIcon } from '../../../components/conversations/sidebar-icons';
import { Icon } from '../../../components/icon';
import { ListGroup, ListGroupItem } from '../../../components/list-group';
import { Notice } from '../../../components/notice';
import { useNotify } from '../../../components/notify';
import { BackendGate, BackendScopeRow, usePanelBackend, type PanelBackend } from '../../../components/settings/backend-scope';
import { SettingsSection } from '../../../components/settings/section';
import { Tag, type TagTone } from '../../../components/tag';
import { Button, ButtonSpinner, ButtonText } from '../../../components/ui/button';
import { Spinner } from '../../../components/ui/spinner';
import { Text } from '../../../components/ui/text';
import { useThemeColors } from '../../../components/use-theme-colors';
import { useT, type MessageKey } from '../../../i18n';
import { CLI_SECTION_ROUTES } from '../../../components/settings/cli-section-routes';
import { cliSections } from '../../../session/cliSections';
import { CliManager, canInstall, canUpgrade, isImageManaged } from '../../../session/cliSettings';
import { useStore } from '../../../session/store';

const STATUS: Record<CliVersionStatus, { key: MessageKey; tone: TagTone }> = {
  upToDate: { key: 'cli.statusUpToDate', tone: 'success' },
  updateAvailable: { key: 'cli.statusUpdateAvailable', tone: 'warning' },
  ahead: { key: 'cli.statusAhead', tone: 'default' },
  unknown: { key: 'cli.statusUnknownLatest', tone: 'default' },
  // Not installed is a normal state with an Install action, not a failure.
  notInstalled: { key: 'cli.statusNotInstalled', tone: 'default' },
  external: { key: 'cli.statusExternal', tone: 'default' },
};

/** `HH:MM` in local time (Hermes' `toLocaleTimeString` options vary by build). */
function clockTime(timestamp: number): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** A CLI has a page when one of its sections (the desktop's tabs) has a screen here. */
function hasPage(cli: CliVersionInfo, providers: readonly ProviderDescriptor[]): boolean {
  if (cli.kind !== 'managed') return false;
  const available = providers.some((item) => item.id === cli.id && item.available);
  return cliSections(cli.id, available).some((id) => CLI_SECTION_ROUTES[id] !== undefined);
}

function openPage(cli: CliVersionInfo): void {
  router.push({ pathname: '/settings/cli/[provider]', params: { provider: cli.id, name: cli.name } });
}

/** One backend's CLIs, kept while the page shows that backend. */
function useCliManager(backend: PanelBackend): CliManager {
  const notify = useNotify();
  const manager = useMemo(() => new CliManager(backend.api, notify), [backend.api, notify]);
  useEffect(() => () => manager.dispose(), [manager]);
  const { open } = backend;
  const { epoch } = backend.status;
  useEffect(() => {
    if (open) void manager.refresh();
  }, [manager, open, epoch]);
  return manager;
}

/**
 * The CLIs on the picked backend (the desktop's `CliManagerPanel`): versions,
 * install, upgrade and "update all"; each CLI with settings opens its page.
 */
export default function CliManagerScreen() {
  const t = useT();
  const backend = usePanelBackend();
  const manager = useCliManager(backend);
  const { providers } = backend.status;
  const state = useStore(manager.state);
  const [iconColor] = useThemeColors(['foreground']);
  const [moreOpen, setMoreOpen] = useState(false);
  const notify = useNotify();
  const [removingIntegration, setRemovingIntegration] = useState(false);
  // TodeX keeps a PreToolUse hook and its MCP servers in Antigravity's global
  // config (shared with the Antigravity app); this takes them out again
  // (the desktop's `CliManagerPanel`). The next Antigravity turn adds them back.
  const removeAntigravityIntegration = async () => {
    const client = backend.api();
    if (!client) return;
    setRemovingIntegration(true);
    try {
      const { removed } = await client.removeAntigravityIntegration();
      notify({ status: 'success', title: t(removed ? 'cli.antigravityIntegrationRemoved' : 'cli.antigravityIntegrationAbsent') });
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t('cli.antigravityIntegrationRemoveFailed') });
    } finally {
      setRemovingIntegration(false);
    }
  };
  const sharedAvailable = providers.some((item) => item.available);

  const installed = state.clis.filter((cli) => cli.status !== 'notInstalled');
  const available = state.clis.filter((cli) => cli.status === 'notInstalled');
  const running = (id: string) => state.operations[id]?.status === 'running';
  const busy = (id: string) => running(id) || state.submitting.includes(id);
  // Collapsed by default; open when nothing is installed or one of its CLIs is mid-install.
  const showAvailable = moreOpen || !installed.length || available.some((cli) => running(cli.id));
  const updatable = manager.updatable();
  const checked = state.checkedAt ? Date.parse(state.checkedAt) : Number.NaN;
  const icon = (cli: CliVersionInfo) => (
    <View className="size-9 items-center justify-center rounded-lg bg-background-secondary-default">
      <ProviderIcon provider={cli.id} color={iconColor ?? 'transparent'} size={20} />
    </View>
  );

  const installedRow = (cli: CliVersionInfo) => {
    const status = isImageManaged(cli) ? { key: 'cli.statusImageManaged' as const, tone: 'default' as const } : STATUS[cli.status];
    const target = cli.status === 'updateAvailable' ? cli.latestVersion : undefined;
    const version = cli.kind === 'managed'
      ? `${cli.currentVersion || t('cli.unavailable')}${cli.status === 'updateAvailable' && cli.latestVersion ? ` → ${cli.latestVersion}` : ''}`
      : undefined;
    const operationError = state.operations[cli.id]?.error;
    return (
      <ListGroupItem
        key={cli.id}
        prefix={icon(cli)}
        title={cli.name}
        description={(
          <View className="gap-0.5">
            {version ? <Text variant="body-2" numberOfLines={1} className="text-text-secondary">{version}</Text> : null}
            {cli.error && cli.error !== operationError ? (
              <Text variant="body-2" numberOfLines={3} className="text-destructive">{t('cli.namedError', { name: cli.name, error: cli.error })}</Text>
            ) : null}
          </View>
        )}
        onPress={hasPage(cli, providers) ? () => openPage(cli) : undefined}
        accessibilityLabel={cli.name}
        suffix={(
          <View className="flex-row items-center gap-1.5">
            {canUpgrade(cli) || running(cli.id) ? (
              <Button size="sm" variant="secondary" isDisabled={busy(cli.id)} onPress={() => { if (cli.kind === 'managed') void manager.start(cli.id, 'upgrade'); }}>
                {running(cli.id) ? <ButtonSpinner /> : null}
                <ButtonText>{running(cli.id) ? t('cli.upgradingNow') : target ? t('cli.upgradeTo', { version: target }) : t('cli.upgradeToLatest')}</ButtonText>
              </Button>
            ) : <Tag tone={status.tone}>{t(status.key)}</Tag>}
            {cli.id === 'antigravity' ? (
              <Button
                size="icon"
                variant="ghost"
                accessibilityLabel={t('cli.antigravityRemoveIntegration')}
                isDisabled={removingIntegration}
                onPress={() => { void removeAntigravityIntegration(); }}
              >
                {removingIntegration ? <ButtonSpinner /> : <Icon name="trash-outline" size={18} className="text-text-secondary" />}
              </Button>
            ) : null}
            {hasPage(cli, providers) ? <Icon name="chevron-forward" size={16} className="text-text-secondary" /> : null}
          </View>
        )}
      />
    );
  };

  return (
    <>
      <Stack.Screen options={{ title: t('app.cliManager') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-5 p-4">
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          <ListGroup>
            <ListGroupItem
              prefix={<Icon name="document-text-outline" size={20} className="text-text-secondary" />}
              title={t('instructionPresets.open')}
              description={t('instructionPresets.description')}
              onPress={() => router.push('/settings/cli/presets')}
              suffix={<Icon name="chevron-forward" size={16} className="text-text-secondary" />}
            />
            {sharedAvailable ? (
              <ListGroupItem
                prefix={<Icon name="extension-puzzle-outline" size={20} className="text-text-secondary" />}
                title={t('cliPage.shared')}
                description={t('cliPage.sharedHint')}
                onPress={() => router.push('/settings/cli/shared')}
                suffix={<Icon name="chevron-forward" size={16} className="text-text-secondary" />}
              />
            ) : null}
          </ListGroup>

          <SettingsSection
            title={backend.profile?.name}
            hint={Number.isNaN(checked) ? undefined : t('cli.checkedAt', { time: clockTime(checked) })}
            action={(
              <Button size="icon" variant="ghost" accessibilityLabel={t('cli.refreshAria')} isDisabled={state.loading} onPress={() => { void manager.refresh({ force: true }); }}>
                <Icon name="refresh" size={18} className="text-text-primary" />
              </Button>
            )}
          >
            {state.loading ? (
              <View className="min-h-32 items-center justify-center"><Spinner accessibilityLabel={t('cli.reading')} /></View>
            ) : state.error ? (
              <Notice status="danger" title={t('cli.readFailed')} description={state.error}>
                <View className="flex-row">
                  <Button size="sm" variant="secondary" onPress={() => { void manager.refresh(); }}><ButtonText>{t('cliSettings.retry')}</ButtonText></Button>
                </View>
              </Notice>
            ) : (
              <>
                {updatable.length > 1 ? (
                  <View className="flex-row justify-end">
                    <Button size="sm" variant="secondary" onPress={() => manager.updateAll()}>
                      <ButtonText>{t('cli.upgradeAll', { count: updatable.length })}</ButtonText>
                    </Button>
                  </View>
                ) : null}
                {installed.length ? <ListGroup>{installed.map(installedRow)}</ListGroup>
                  : state.clis.length ? <Text variant="body-2" className="px-1 text-text-secondary">{t('cli.noneInstalled')}</Text> : null}
              </>
            )}
          </SettingsSection>

          {!state.loading && available.length ? (
            <SettingsSection>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showAvailable }}
                onPress={() => setMoreOpen(!showAvailable)}
                className="flex-row items-center gap-2 px-1 py-1"
              >
                <Text weight="semibold">{t('cli.installMore')}</Text>
                <Tag>{available.length}</Tag>
                <Text variant="body-2" numberOfLines={1} className="flex-1 text-text-secondary">{t('cli.installMoreHint')}</Text>
                <Icon name={showAvailable ? 'chevron-up' : 'chevron-down'} size={18} className="text-text-secondary" />
              </Pressable>
              {showAvailable ? (
                <ListGroup>
                  {available.map((cli) => (
                    <ListGroupItem
                      key={cli.id}
                      prefix={icon(cli)}
                      title={cli.name}
                      description={`${t('cli.latestVersion')} ${cli.latestVersion || t('cli.notFetched')}`}
                      suffix={isImageManaged(cli) ? <Tag>{t('cli.statusImageManaged')}</Tag>
                        : cli.kind === 'managed' ? (
                          <Button size="sm" variant="secondary" isDisabled={!canInstall(cli) || busy(cli.id)} onPress={() => { void manager.start(cli.id, 'install'); }}>
                            {running(cli.id) ? <ButtonSpinner /> : null}
                            <ButtonText>{running(cli.id) ? t('cli.installingNow') : t('cli.install')}</ButtonText>
                          </Button>
                        ) : <Tag>{t('cli.statusExternal')}</Tag>}
                    />
                  ))}
                </ListGroup>
              ) : null}
            </SettingsSection>
          ) : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}
