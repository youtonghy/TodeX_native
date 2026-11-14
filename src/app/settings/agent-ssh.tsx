import {
  AGENT_LOCAL_HOST,
  AGENT_OUTPUT_FILTER_AGGRESSIVE_CATEGORIES,
  AGENT_OUTPUT_FILTER_STANDARD_CATEGORIES,
  isNotFoundError,
  type AgentLocalTerminal,
  type AgentOutputFilter,
  type AgentOutputFilterCategory,
  type AgentSshApproval,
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
import { Button, ButtonText } from '../../components/ui/button';
import { Switch } from '../../components/ui/switch';
import { useT, type MessageKey } from '../../i18n';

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
  const save = async (next: T) => {
    const client = api();
    if (!client) return;
    setSaving(true);
    try {
      setValue(await write(client, next));
    } catch (error) {
      notify({ status: 'danger', title: error instanceof Error ? error.message : t(failure) });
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
const readFilter = (api: V2ApiClient) => api.getAgentOutputFilter();
const writeFilter = (api: V2ApiClient, value: AgentOutputFilter) => api.setAgentOutputFilter(value);

function LoadFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  const t = useT();
  return (
    <Notice status="danger" description={message}>
      <View className="flex-row">
        <Button size="sm" variant="secondary" onPress={onRetry}><ButtonText>{t('settings.retry')}</ButtonText></Button>
      </View>
    </Notice>
  );
}

/**
 * What agents may do over the TodeX SSH tools on the picked backend: the
 * local terminal host, connection approval and the output filter (the
 * desktop's `AgentLocalTerminalSettings`, `AgentSshApprovalSettings` and
 * `AgentOutputFilterSettings`; custom filter keys stay on the desktop).
 * Every switch saves at once; a backend that predates a setting hides it.
 */
export default function AgentSshScreen() {
  const backend = usePanelBackend();
  return <AgentSshSettings key={backend.profile?.id} backend={backend} />;
}

function AgentSshSettings({ backend }: { backend: PanelBackend }) {
  const t = useT();
  const { api, open } = backend;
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
        <Switch
          accessibilityLabel={t(CATEGORY_KEYS[category].label)}
          value={filterValue?.categories[category] === true}
          isDisabled={!filterValue || filter.saving || !filterValue.enabled}
          onToggle={() => { if (filterValue) void filter.save({ ...filterValue, categories: { ...filterValue.categories, [category]: filterValue.categories[category] !== true } }); }}
        />
      )}
    />
  );
  const aggressive = AGENT_OUTPUT_FILTER_AGGRESSIVE_CATEGORIES.filter(known);

  return (
    <>
      <Stack.Screen options={{ title: t('settingsPage.agentSsh') }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" className="flex-1 bg-background-full" contentContainerClassName="gap-6 p-4">
        <BackendScopeRow backend={backend} />
        <BackendGate backend={backend}>
          {local.value !== null ? (
            <SettingsSection title={t('agentLocal.title')}>
              {local.value === undefined && local.loadError ? <LoadFailed message={t('agentLocal.loadFailed', { error: local.loadError })} onRetry={() => { local.refresh(); }} /> : (
                <ListGroup>
                  <ListGroupItem
                    title={t('agentLocal.enabled')}
                    description={t('agentLocal.enabledHint')}
                    suffix={(
                      <Switch
                        accessibilityLabel={t('agentLocal.enabled')}
                        value={localEnabled}
                        isDisabled={!local.value || local.saving}
                        onToggle={() => { if (local.value) void local.save({ ...local.value, enabled: !local.value.enabled }); }}
                      />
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
                      <Switch
                        accessibilityLabel={t('agentSshApproval.enabled')}
                        value={approval.value?.enabled === true}
                        isDisabled={!approval.value || approval.saving}
                        onToggle={() => { if (approval.value) void approval.save({ ...approval.value, enabled: !approval.value.enabled }); }}
                      />
                    )}
                  />
                  {approval.value?.enabled ? (
                    <ListGroupItem
                      title={t('agentSshApproval.scope')}
                      description={t('agentSshApproval.scopeHint')}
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
                      <Switch
                        accessibilityLabel={t('agentOutputFilter.enabled')}
                        value={filterValue?.enabled === true}
                        isDisabled={!filterValue || filter.saving}
                        onToggle={() => { if (filterValue) void filter.save({ ...filterValue, enabled: !filterValue.enabled }); }}
                      />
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
        </BackendGate>
      </ScrollView>
    </>
  );
}
