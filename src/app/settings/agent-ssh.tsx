import {
  AGENT_LOCAL_HOST,
  AGENT_OUTPUT_FILTER_AGGRESSIVE_CATEGORIES,
  AGENT_OUTPUT_FILTER_CUSTOM_KEYS_LIMIT,
  AGENT_OUTPUT_FILTER_STANDARD_CATEGORIES,
  SSH_SERVER_ALIVE_COUNT_MAX_RANGE,
  SSH_SERVER_ALIVE_INTERVAL_RANGE,
  isNotFoundError,
  isValidAgentOutputFilterKey,
  type AgentLocalTerminal,
  type AgentOutputFilter,
  type AgentOutputFilterCategory,
  type AgentSshApproval,
  type SshConnectionSettings,
} from '@todex/protocol/ssh';
import type { V2ApiClient } from '@todex/protocol/v2';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { ListGroup, ListGroupItem } from '../../components/list-group';
import { Notice } from '../../components/notice';
import { useNotify } from '../../components/notify';
import { BackendGate, BackendScopeRow, usePanelBackend, type PanelBackend } from '../../components/settings/backend-scope';
import { SettingsSection } from '../../components/settings/section';
import { SelectMenu } from '../../components/settings/select-menu';
import { useT, type MessageKey } from '../../i18n';
import { Button } from '@todex/beui/beui/components/button';
import { Input } from '@todex/beui/beui/components/input';
import { Switch } from '@todex/beui/beui/components/switch';
import { iconSource } from '../../components/icon';
import { Text } from '../../components/text';
import { parseBoundedInteger } from '../../session/settingsFields';

const CATEGORY_KEYS: Record<AgentOutputFilterCategory, { label: MessageKey; hint: MessageKey }> = {
  privateKey: { label: 'agentOutputFilter.privateKey', hint: 'agentOutputFilter.privateKeyHint' },
  publicKey: { label: 'agentOutputFilter.publicKey', hint: 'agentOutputFilter.publicKeyHint' },
  credential: { label: 'agentOutputFilter.credential', hint: 'agentOutputFilter.credentialHint' },
  bankCard: { label: 'agentOutputFilter.bankCard', hint: 'agentOutputFilter.bankCardHint' },
  idCard: { label: 'agentOutputFilter.idCard', hint: 'agentOutputFilter.idCardHint' },
  proxyCredential: { label: 'agentOutputFilter.proxyCredential', hint: 'agentOutputFilter.proxyCredentialHint' },
  urlToken: { label: 'agentOutputFilter.urlToken', hint: 'agentOutputFilter.urlTokenHint' },
  highEntropy: { label: 'agentOutputFilter.highEntropy', hint: 'agentOutputFilter.highEntropyHint' },
  uuid: { label: 'agentOutputFilter.uuid', hint: 'agentOutputFilter.uuidHint' },
  email: { label: 'agentOutputFilter.email', hint: 'agentOutputFilter.emailHint' },
  phone: { label: 'agentOutputFilter.phone', hint: 'agentOutputFilter.phoneHint' },
  publicIp: { label: 'agentOutputFilter.publicIp', hint: 'agentOutputFilter.publicIpHint' },
};

/**
 * A backend setting read once and saved on every change: `undefined` while
 * loading, `null` on a backend that predates it (404), as the desktop's
 * agent SSH cards treat them.
 */
function useBackendSetting<T>(api: () => V2ApiClient | null, enabled: boolean, read: (api: V2ApiClient) => Promise<T>, write: (api: V2ApiClient, value: T) => Promise<T>, failure: MessageKey) {
  const t = useT();
  const notify = useNotify();
  const [value, setValue] = useState<T | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The page remounts per backend (`key`), so this only loads.
  useEffect(() => {
    const client = enabled ? api() : null;
    if (!client) return;
    let current = true;
    read(client).then(
      (next) => { if (current) setValue(next); },
      (error: unknown) => {
        if (!current) return;
        if (isNotFoundError(error)) setValue(null);
        else setLoadError(error instanceof Error ? error.message : String(error));
      },
    );
    return () => { current = false; };
  }, [api, enabled, read, attempt]);
  const refresh = () => {
    setLoadError(null);
    setAttempt((count) => count + 1);
  };
  /** Whether the backend took it; a refusal is shown as a notice. */
  const save = async (next: T): Promise<boolean> => {
    const client = api();
    if (!client) return false;
    setSaving(true);
    try {
      setValue(await write(client, next));
      return true;
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t(failure) });
      return false;
    } finally {
      setSaving(false);
    }
  };
  return { value, loadError, saving, refresh, save };
}

const readLocal = (api: V2ApiClient) => api.getAgentLocal();
const writeLocal = (api: V2ApiClient, value: AgentLocalTerminal) => api.setAgentLocal(value);
const readApproval = (api: V2ApiClient) => api.getAgentSshApproval();
const writeApproval = (api: V2ApiClient, value: AgentSshApproval) => api.setAgentSshApproval(value);
const readSsh = (api: V2ApiClient) => api.getSshSettings();
const writeSsh = (api: V2ApiClient, value: SshConnectionSettings) => api.setSshSettings(value);
const readFilter = (api: V2ApiClient) => api.getAgentOutputFilter();
const writeFilter = (api: V2ApiClient, value: AgentOutputFilter) => api.setAgentOutputFilter(value);

function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useT();
  return (
    <Notice status="danger" description={message}>
      <View className="flex-row">
        <Button size="sm" variant="secondary" onPress={onRetry}>{t('settings.retry')}</Button>
      </View>
    </Notice>
  );
}

/**
 * SSH on the picked backend, as the desktop's SSH settings section: the
 * connection defaults every ssh run uses (`BackendSshSettings`), then what
 * agents may do over the TodeX SSH tools: the local terminal host, connection
 * approval and the output filter with its custom keys
 * (`AgentLocalTerminalSettings`, `AgentSshApprovalSettings`,
 * `AgentOutputFilterSettings`). Every switch saves at once, the keepalive
 * numbers with their button; a backend that predates a setting hides it.
 */
export default function AgentSshScreen() {
  const backend = usePanelBackend();
  return <AgentSshSettings key={backend.profile?.id} backend={backend} />;
}

function AgentSshSettings({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const { api, open } = backend;
  const ssh = useBackendSetting(api, open, readSsh, writeSsh, 'sshSettings.saveFailed');
  const local = useBackendSetting(api, open, readLocal, writeLocal, 'agentLocal.saveFailed');
  const approval = useBackendSetting(api, open, readApproval, writeApproval, 'agentSshApproval.saveFailed');
  const filter = useBackendSetting(api, open, readFilter, writeFilter, 'agentOutputFilter.saveFailed');
  // An SSH host the Local host shadows for agents, when there is one.
  const [shadowedAlias, setShadowedAlias] = useState<string | null>(null);
  const localEnabled = local.value?.enabled === true;
  useEffect(() => {
    const client = api();
    if (!localEnabled || !client) return;
    let cancelled = false;
    const name = AGENT_LOCAL_HOST.toLowerCase();
    client.listSshHosts()
      .then(({ hosts }) => { if (!cancelled) setShadowedAlias(hosts.find((host) => host.alias.toLowerCase() === name)?.alias ?? null); })
      // The warning is a courtesy; a failed host list just leaves it out.
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [api, localEnabled]);

  const filterValue = filter.value;
  const known = (category: AgentOutputFilterCategory) => Boolean(filterValue && category in filterValue.categories);
  const categoryRow = (category: AgentOutputFilterCategory) => (
    <ListGroupItem
      key={category}
      title={t(CATEGORY_KEYS[category].label)}
      description={t(CATEGORY_KEYS[category].hint)}
      suffix={(
        <Switch accessibilityLabel={t(CATEGORY_KEYS[category].label)} checked={filterValue?.categories[category] === true} disabled={!filterValue || filter.saving || !filterValue.enabled} onCheckedChange={() => { if (filterValue) void filter.save({ ...filterValue, categories: { ...filterValue.categories, [category]: filterValue.categories[category] !== true } }); }} />
      )}
    />
  );
  const aggressive = AGENT_OUTPUT_FILTER_AGGRESSIVE_CATEGORIES.filter(known);

  return (
    <>
      <Stack.Screen options={{ title: t('settingsPage.agentSsh') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background" contentContainerClassName="gap-6 p-4">
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          {ssh.value === null ? <Notice status="warning" description={t('sshSettings.unsupported')} /> : (
            <SettingsSection title={t('settings.ssh')}>
              {ssh.value === undefined && ssh.loadError ? <LoadFailed message={t('sshSettings.loadFailed', { error: ssh.loadError })} onRetry={() => { ssh.refresh(); }} /> : (
                <SshConnectionDefaults key={ssh.value ? 'loaded' : 'loading'} settings={ssh.value} saving={ssh.saving} onSave={ssh.save} />
              )}
            </SettingsSection>
          )}

          {local.value !== null ? (
            <SettingsSection title={t('agentLocal.title')}>
              {local.value === undefined && local.loadError ? <LoadFailed message={t('agentLocal.loadFailed', { error: local.loadError })} onRetry={() => { local.refresh(); }} /> : (
                <ListGroup>
                  <ListGroupItem
                    title={t('agentLocal.enabled')}
                    description={t('agentLocal.enabledHint')}
                    suffix={(
                      <Switch accessibilityLabel={t('agentLocal.enabled')} checked={localEnabled} disabled={!local.value || local.saving} onCheckedChange={() => { if (local.value) void local.save({ ...local.value, enabled: !local.value.enabled }); }} />
                    )}
                  />
                </ListGroup>
              )}
              {localEnabled && shadowedAlias ? <Notice status="warning" description={t('agentLocal.shadowedHost', { alias: shadowedAlias })} /> : null}
            </SettingsSection>
          ) : null}

          {approval.value !== null ? (
            <SettingsSection title={t('agentSshApproval.title')}>
              {approval.value === undefined && approval.loadError ? <LoadFailed message={t('agentSshApproval.loadFailed', { error: approval.loadError })} onRetry={() => { approval.refresh(); }} /> : (
                <ListGroup>
                  <ListGroupItem
                    title={t('agentSshApproval.enabled')}
                    description={t('agentSshApproval.enabledHint')}
                    suffix={(
                      <Switch accessibilityLabel={t('agentSshApproval.enabled')} checked={approval.value?.enabled === true} disabled={!approval.value || approval.saving} onCheckedChange={() => { if (approval.value) void approval.save({ ...approval.value, enabled: !approval.value.enabled }); }} />
                    )}
                  />
                  {approval.value?.enabled ? (
                    <ListGroupItem
                      title={t('agentSshApproval.scope')}
                      description={t('agentSshApproval.scopeHint')}
                      wrapSuffix
                      suffix={(
                        <SelectMenu
                          label={t('agentSshApproval.scope')}
                          value={approval.value.scope}
                          isDisabled={approval.saving}
                          options={[{ id: 'host', label: t('agentSshApproval.scopeHost') }, { id: 'command', label: t('agentSshApproval.scopeCommand') }]}
                          onChange={(scope) => { if (approval.value) void approval.save({ ...approval.value, scope }); }}
                        />
                      )}
                    />
                  ) : null}
                </ListGroup>
              )}
            </SettingsSection>
          ) : null}

          {filterValue !== null ? (
            <SettingsSection title={t('agentOutputFilter.title')}>
              {filterValue === undefined && filter.loadError ? <LoadFailed message={t('agentOutputFilter.loadFailed', { error: filter.loadError })} onRetry={() => { filter.refresh(); }} /> : (
                <ListGroup>
                  <ListGroupItem
                    title={t('agentOutputFilter.enabled')}
                    description={t('agentOutputFilter.enabledHint')}
                    suffix={(
                      <Switch accessibilityLabel={t('agentOutputFilter.enabled')} checked={filterValue?.enabled === true} disabled={!filterValue || filter.saving} onCheckedChange={() => { if (filterValue) void filter.save({ ...filterValue, enabled: !filterValue.enabled }); }} />
                    )}
                  />
                  {AGENT_OUTPUT_FILTER_STANDARD_CATEGORIES.filter(known).map(categoryRow)}
                </ListGroup>
              )}
            </SettingsSection>
          ) : null}

          {filterValue && aggressive.length ? (
            <SettingsSection title={t('agentOutputFilter.aggressiveTitle')} hint={t('agentOutputFilter.aggressiveHint')}>
              <ListGroup>{aggressive.map(categoryRow)}</ListGroup>
            </SettingsSection>
          ) : null}

          {filterValue?.customKeys !== undefined ? (
            <CustomKeysEditor
              keys={filterValue.customKeys}
              isDisabled={filter.saving || !filterValue.enabled}
              onSave={(customKeys) => filter.save({ ...filterValue, customKeys })}
            />
          ) : null}
        </BackendGate>
      </ScrollView>
    </>
  );
}

/**
 * The desktop's `BackendSshSettings`: trusting new host keys and the
 * keepalive switch save at once and keep unsaved numbers in their fields;
 * the numbers save with the button, so a half-typed value never reaches the
 * backend.
 */
function SshConnectionDefaults({ settings, saving, onSave }: {
  settings: SshConnectionSettings | undefined;
  saving: boolean;
  onSave: (next: SshConnectionSettings) => Promise<boolean>;
}) {
  const t = useT();
  const [intervalText, setIntervalText] = useState(settings ? String(settings.serverAliveInterval) : '');
  const [countMaxText, setCountMaxText] = useState(settings ? String(settings.serverAliveCountMax) : '');
  const reset = (next: SshConnectionSettings) => {
    setIntervalText(String(next.serverAliveInterval));
    setCountMaxText(String(next.serverAliveCountMax));
  };
  const interval = parseBoundedInteger(intervalText, SSH_SERVER_ALIVE_INTERVAL_RANGE);
  const countMax = parseBoundedInteger(countMaxText, SSH_SERVER_ALIVE_COUNT_MAX_RANGE);
  const changed = settings !== undefined && (interval !== settings.serverAliveInterval || countMax !== settings.serverAliveCountMax);
  const disabled = settings === undefined || saving;
  const detectSeconds = settings ? (interval ?? settings.serverAliveInterval) * (countMax ?? settings.serverAliveCountMax) : undefined;
  const numberRow = (label: MessageKey, hint: MessageKey, range: { min: number; max: number }, value: string, valid: boolean, onChange: (text: string) => void) => (
    <ListGroupItem
      title={t(label)}
      description={t(hint)}
      wrapSuffix
      suffix={(
        <Input
          className="w-28"
          value={value}
          onChangeText={onChange}
          accessibilityLabel={t(label)}
          keyboardType="number-pad"
          inputMode="numeric"
          disabled={disabled}
          error={valid ? undefined : t('cliSettings.integerRange', range)}
        />
      )}
    />
  );
  return (
    <>
      <ListGroup>
        {/* Absent on backends that predate the setting (they check strictly). */}
        {settings?.acceptNewHostKeys !== undefined ? (
          <ListGroupItem
            title={t('sshSettings.acceptNewHostKeys')}
            description={t('sshSettings.acceptNewHostKeysHint')}
            suffix={<Switch accessibilityLabel={t('sshSettings.acceptNewHostKeys')} checked={settings.acceptNewHostKeys} disabled={disabled} onCheckedChange={() => { void onSave({ ...settings, acceptNewHostKeys: !settings.acceptNewHostKeys }); }} />}
          />
        ) : null}
        <ListGroupItem
          title={t('sshSettings.keepAlive')}
          description={detectSeconds === undefined ? undefined : t('sshSettings.keepAliveHint', { seconds: detectSeconds })}
          suffix={<Switch accessibilityLabel={t('sshSettings.keepAlive')} checked={settings?.serverAliveEnabled === true} disabled={disabled} onCheckedChange={() => { if (settings) void onSave({ ...settings, serverAliveEnabled: !settings.serverAliveEnabled }); }} />}
        />
        {numberRow('sshSettings.interval', 'sshSettings.intervalHint', SSH_SERVER_ALIVE_INTERVAL_RANGE, intervalText, interval !== undefined, setIntervalText)}
        {numberRow('sshSettings.countMax', 'sshSettings.countMaxHint', SSH_SERVER_ALIVE_COUNT_MAX_RANGE, countMaxText, countMax !== undefined, setCountMaxText)}
      </ListGroup>
      <Text size="sm" className="px-1 text-muted">{t('sshSettings.applyNote')}</Text>
      <View className="flex-row gap-2">
        <Button
          size="sm"
          disabled={disabled || !changed || interval === undefined || countMax === undefined}
          onPress={() => {
            if (!settings || interval === undefined || countMax === undefined) return;
            void onSave({ ...settings, serverAliveInterval: interval, serverAliveCountMax: countMax }).then((saved) => { if (saved) reset({ ...settings, serverAliveInterval: interval, serverAliveCountMax: countMax }); });
          }}
        >
          {t('common.save')}
        </Button>
        {changed && settings ? <Button size="sm" variant="secondary" disabled={saving} onPress={() => { reset(settings); }}>{t('common.cancel')}</Button> : null}
      </View>
    </>
  );
}

/** Extra key names whose values are hidden like passwords (the desktop's `CustomKeysEditor`). */
function CustomKeysEditor({ keys, isDisabled, onSave }: {
  keys: string[];
  isDisabled: boolean;
  onSave: (keys: string[]) => Promise<boolean>;
}) {
  const t = useT();
  const [draft, setDraft] = useState('');
  const key = draft.trim();
  const error = !key
    ? undefined
    : !isValidAgentOutputFilterKey(key)
      ? t('agentOutputFilter.customKeysInvalid')
      : keys.some((existing) => existing.toLowerCase() === key.toLowerCase())
        ? t('agentOutputFilter.customKeysDuplicate')
        : keys.length >= AGENT_OUTPUT_FILTER_CUSTOM_KEYS_LIMIT
          ? t('agentOutputFilter.customKeysLimit', { count: AGENT_OUTPUT_FILTER_CUSTOM_KEYS_LIMIT })
          : undefined;
  const canAdd = Boolean(key) && !error && !isDisabled;
  const add = async () => {
    if (canAdd && await onSave([...keys, key])) setDraft('');
  };
  return (
    <SettingsSection title={t('agentOutputFilter.customKeys')} hint={t('agentOutputFilter.customKeysHint')}>
      {keys.length ? (
        <ListGroup>
          {keys.map((existing) => (
            <ListGroupItem
              key={existing}
              title={existing}
              suffix={<Button size="icon" variant="ghost" disabled={isDisabled} accessibilityLabel={t('agentOutputFilter.customKeysRemove', { key: existing })} icon={iconSource('trash-outline')} onPress={() => { void onSave(keys.filter((other) => other !== existing)); }} />}
            />
          ))}
        </ListGroup>
      ) : null}
      <View className="flex-row items-start gap-2">
        <Input
          className="flex-1"
          value={draft}
          onChangeText={setDraft}
          placeholder={t('agentOutputFilter.customKeysPlaceholder')}
          accessibilityLabel={t('agentOutputFilter.customKeysPlaceholder')}
          autoCapitalize="none"
          autoCorrect={false}
          disabled={isDisabled}
          error={error}
          returnKeyType="done"
          onSubmitEditing={() => { void add(); }}
        />
        <Button size="sm" variant="outline" disabled={!canAdd} onPress={() => { void add(); }}>{t('agentOutputFilter.customKeysAdd')}</Button>
      </View>
    </SettingsSection>
  );
}
